import { Check, Clapperboard, Code2, Compass, CornerDownRight, Folder, Images, Palette as PaletteIcon, Waypoints, Inbox as InboxIcon, KeyRound, LayoutTemplate, LogOut, Monitor, Moon, Route, Search, Settings as SettingsIcon, ShieldCheck, Sprout, Sun, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Editor } from "./editor/Editor";
import { Inbox } from "./Inbox";
import { api } from "./lib/api";
import { socket } from "./lib/socket";
import type { JourneySummary, Project } from "./lib/types";
import { cx, journeyPath, type Lens, mod, navigate, setLens, useData, useHotkeys, useLens, useLocation } from "./lib/util";
import { Library } from "./Library";
import { Pages } from "./Pages";
import { Starts } from "./Starts";
import { Screens } from "./Screens";
import { AppMapView } from "./Map";
import { AtlasView } from "./Atlas";
import { Style } from "./Style";
import { BriefPage } from "./Briefs";
import { ChangesPage, PrintJourney } from "./Extras";
import { Settings } from "./Settings";
import { Storyboard } from "./story/Storyboard";
import { Button, Dialog, Kbd, MenuButton, Segmented, StatusDot, Toasts } from "./ui";

const ProjectContext = createContext<Project | null>(null);
export const useProject = () => useContext(ProjectContext)!;
/**
 * What this person may do here. On a served Studio nobody changes or runs anything: `edit` and `manage` are off
 * for everyone, and what is left is looking, commenting and (for those who look after it) resolving.
 */
export function useCan() {
  const p = useProject();
  const role = p.me.role, staff = role === "maintainer" || role === "admin";
  return { comment: role !== "viewer", resolve: staff, edit: !p.readOnly && role !== "viewer", manage: !p.readOnly && staff, reveal: !p.readOnly && (p.access === "local" || role === "admin") };
}

type Theme = "system" | "light" | "dark";
function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem("js-theme") as Theme) || "system");
  useEffect(() => {
    if (theme === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    localStorage.setItem("js-theme", theme);
  }, [theme]);
  return [theme, setTheme] as const;
}

export function App() {
  return (
    <Toasts>
      <Root />
    </Toasts>
  );
}

function Root() {
  const [signedOut, setSignedOut] = useState(false);
  const project = useData(() => api.project(), [signedOut]);
  useEffect(() => {
    const on = () => setSignedOut(true);
    window.addEventListener("studio:signed-out", on);
    return () => window.removeEventListener("studio:signed-out", on);
  }, []);
  useEffect(() => {
    if (project.data) socket.open();
  }, [project.data]);

  if (signedOut || (project.error && !project.data)) {
    if (signedOut) return <SignIn onDone={() => (setSignedOut(false), project.reload())} />;
    return (
      <div className="page-loading">
        <div className="empty">
          <h3>The Studio is not responding</h3>
          <p>{project.error}</p>
          <Button onClick={project.reload}>Try again</Button>
        </div>
      </div>
    );
  }
  if (!project.data) return <div className="page-loading"><span className="spinner is-lg" /></div>;
  return (
    <ProjectContext.Provider value={project.data}>
      <Shell reloadProject={project.reload} />
    </ProjectContext.Provider>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.login(key);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  };
  return (
    <div className="signin">
      <form onSubmit={submit}>
        <Logo />
        <h1>Sign in to Journey Studio</h1>
        <p>Paste the personal key your team's admin gave you.</p>
        <input className="input is-mono" type="password" autoFocus value={key} onChange={(e) => (setKey(e.target.value), setError(""))} placeholder="js_…" aria-label="Personal key" />
        {error && <p className="form-error" role="alert">{error}</p>}
        <Button variant="primary" type="submit" busy={busy} disabled={!key.trim()} icon={<KeyRound size={14} />}>Sign in</Button>
      </form>
    </div>
  );
}

export const Logo = () => (
  <svg className="logo" viewBox="0 0 32 32" aria-hidden>
    <defs><linearGradient id="logo-fill" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--accent)" /><stop offset="1" stopColor="var(--accent-3)" /></linearGradient></defs>
    <rect width="32" height="32" rx="8.5" />
    <path d="M9 22c4 0 3-12 7-12s3 12 7 12" fill="none" strokeWidth="2.6" strokeLinecap="round" />
    <circle cx="9" cy="22" r="2.4" />
    <circle cx="23" cy="22" r="2.4" />
  </svg>
);

function Shell({ reloadProject }: { reloadProject: () => void }) {
  // Starting points are part of the project's description: when one is saved anywhere, it is read again.
  useEffect(() => {
    window.addEventListener("studio:project", reloadProject);
    return () => window.removeEventListener("studio:project", reloadProject);
  }, [reloadProject]);
  const project = useProject();
  const { path } = useLocation();
  const [theme, setTheme] = useTheme();
  const lens = useLens();
  const [palette, setPalette] = useState(false);
  const [online, setOnline] = useState(true);
  const [openCount, setOpenCount] = useState(0);
  useEffect(() => socket.onStatus(setOnline), []);
  const loadCount = useCallback(() => api.threads({ status: "open" }).then((t) => setOpenCount(t.length), () => {}), []);
  useEffect(() => {
    loadCount();
    return socket.on((m) => m.t === "threads" && loadCount());
  }, [loadCount]);
  useHotkeys({ "mod+k": (e) => (e.preventDefault(), setPalette(true)) });

  const journeyId = path.startsWith("/j/") ? decodeURIComponent(path.slice(3)) : null;
  const storyId = path.startsWith("/s/") ? decodeURIComponent(path.slice(3)) : null;
  const section = journeyId || storyId ? "journeys" : path === "/inbox" ? "inbox" : path === "/settings" ? "settings" : path === "/pages" ? "pages" : path === "/data" ? "data" : path === "/screens" ? "screens" : path === "/map" ? "map" : path === "/atlas" ? "atlas" : path === "/style" ? "style" : "journeys";
  // Opening a journey on one side puts the whole Studio on that side.
  useEffect(() => {
    if (journeyId) setLens("dev");
    else if (storyId) setLens("product");
  }, [journeyId, storyId]);
  const switchLens = (next: Lens) => {
    setLens(next);
    const open = journeyId ?? storyId;
    if (open) navigate(journeyPath(open, next));
  };

  // What the status bar says about the whole project.
  const all = useData(() => api.journeys(), []);
  useEffect(() => socket.on((m) => (m.t === "journeys" || (m.t === "run" && m.done)) && all.reload()), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(0);
  useEffect(() => {
    const load = () => api.runs().then((r) => setBusy(r.active.length), () => {});
    load();
    return socket.on((m) => m.t === "run" && load());
  }, []);
  const js = all.data ?? [];
  const holding = js.filter((j) => j.lastRun?.status === "passed").length;
  const failing = js.filter((j) => j.lastRun?.status === "failed").length;
  const steps = js.reduce((n, j) => n + j.steps, 0);
  const proven = js.reduce((n, j) => n + (j.proof ?? []).filter(Boolean).length, 0);

  return (
    <div className="shell" data-lens={lens}>
      <aside className="rail" aria-label="Sections">
        <button type="button" className="rail-logo" onClick={() => navigate("/")} title={`${project.name}: all journeys`} aria-label="All journeys"><Logo /></button>
        <button type="button" className={cx("rail-btn", section === "journeys" && "is-on")} onClick={() => navigate("/")} title="Journeys" aria-label="Journeys"><Route size={19} /></button>
        <button type="button" className={cx("rail-btn", section === "inbox" && "is-on")} onClick={() => navigate("/inbox")} title={openCount ? `Review (${openCount} open)` : "Review"} aria-label="Review">
          <InboxIcon size={19} />{openCount > 0 && <span className="rail-count">{openCount}</span>}
        </button>
        <button type="button" className={cx("rail-btn", section === "screens" && "is-on")} onClick={() => navigate("/screens")} title="Screens" aria-label="Screens"><Images size={19} /></button>
        <button type="button" className={cx("rail-btn", section === "map" && "is-on")} onClick={() => navigate("/map")} title="Map" aria-label="Map"><Waypoints size={19} /></button>
        <button type="button" className={cx("rail-btn", section === "atlas" && "is-on")} onClick={() => navigate("/atlas")} title="Atlas" aria-label="Atlas"><Compass size={19} /></button>
        <button type="button" className={cx("rail-btn", section === "style" && "is-on")} onClick={() => navigate("/style")} title="Style" aria-label="Style"><PaletteIcon size={19} /></button>
        <button type="button" className={cx("rail-btn", section === "pages" && "is-on")} onClick={() => navigate("/pages")} title="Pages" aria-label="Pages"><LayoutTemplate size={19} /></button>
        <button type="button" className={cx("rail-btn", section === "data" && "is-on")} onClick={() => navigate("/data")} title="Starting data" aria-label="Starting data"><Sprout size={19} /></button>
        <button type="button" className="rail-btn" onClick={() => setPalette(true)} title={`Find a journey or command (${mod}K)`} aria-label="Find"><Search size={19} /></button>
        <span className="rail-gap" />
        <MenuButton
          label="Theme"
          align="start"
          className="rail-btn"
          items={[
            { label: "Match system", icon: <Monitor size={14} />, checked: theme === "system", onSelect: () => setTheme("system") },
            { label: "Light", icon: <Sun size={14} />, checked: theme === "light", onSelect: () => setTheme("light") },
            { label: "Dark", icon: <Moon size={14} />, checked: theme === "dark", onSelect: () => setTheme("dark") },
          ]}
        >
          {theme === "dark" ? <Moon size={18} /> : theme === "light" ? <Sun size={18} /> : <Monitor size={18} />}
        </MenuButton>
        <button type="button" className={cx("rail-btn", section === "settings" && "is-on")} onClick={() => navigate("/settings")} title="Settings" aria-label="Settings"><SettingsIcon size={18} /></button>
        {project.access === "team" && <button type="button" className="rail-btn" onClick={() => api.logout().then(() => location.reload())} title="Sign out" aria-label="Sign out"><LogOut size={17} /></button>}
        <span className="me" title={`${project.me.name} · ${project.me.role}`}>{project.me.name.slice(0, 1).toUpperCase()}</span>
      </aside>
      <div className="shell-col">
        <header className="topbar">
          <button type="button" className="brand" onClick={() => navigate("/")} title="All journeys"><span>{project.name}</span></button>
          <button type="button" className="searchbtn" onClick={() => setPalette(true)}>
            <Search size={14} /> <span>Search</span> <Kbd>{mod}K</Kbd>
          </button>
          <div className="topbar-right">
            <Segmented label="Side" value={lens} onChange={switchLens} options={[{ value: "product", label: <><Clapperboard size={14} />Product</>, title: "Journeys as pictures: watch, point, review" }, { value: "dev", label: <><Code2 size={14} />Dev</>, title: "Journeys as files: steps, source, output" }]} />
          </div>
        </header>
        {!online && <div className="banner is-warn" role="alert">Reconnecting to the Studio… Is it still running in your terminal?</div>}
        <main className="shell-main">
          {storyId ? <Storyboard key={storyId} id={storyId} /> : journeyId ? <Editor key={journeyId} id={journeyId} /> : path === "/inbox" ? <Inbox /> : path === "/pages" ? <Pages /> : path === "/screens" ? <Screens /> : path === "/map" ? <AppMapView /> : path === "/atlas" ? <AtlasView /> : path === "/style" ? <Style /> : path === "/brief" ? <BriefPage /> : path === "/print" ? <PrintJourney /> : path === "/changes" ? <ChangesPage /> : path === "/data" ? <Starts reloadProject={reloadProject} /> : path === "/settings" ? <Settings reloadProject={reloadProject} /> : <Library reloadProject={reloadProject} />}
        </main>
        <footer className="statusbar">
          {project.readOnly ? <a className="sb-item" href={project.baseURL} target="_blank" rel="noreferrer" title="Open the app">{project.baseURL.replace(/^https?:\/\//, "")}</a> : <button type="button" className={cx("sb-item", !project.appReachable && "is-fail")} onClick={reloadProject} title={project.appReachable ? `Your app is answering at ${project.baseURL}. Click to check again.` : `Nothing is answering at ${project.baseURL}. Start your app, then click to check again.`}>
            <StatusDot status={project.appReachable ? "passed" : "failed"} size={7} />{project.baseURL.replace(/^https?:\/\//, "")}
          </button>}
          <button type="button" className="sb-item" onClick={() => navigate("/changes")} title="What changed in the last 60 days"><Folder size={12} />{project.journeysDir}/</button>
          {js.length > 0 && (
            <>
              <button type="button" className="sb-item is-pass" onClick={() => navigate("/")} title="Journeys whose last run passed"><Check size={12} />{holding}</button>
              <button type="button" className={cx("sb-item", failing > 0 && "is-fail")} onClick={() => navigate("/?show=failing")} title="Journeys whose last run failed"><X size={12} />{failing}</button>
              <span className="sb-item" title={`${proven} of ${steps} steps are followed by at least one check`}><ShieldCheck size={12} />{steps ? Math.round((proven / steps) * 100) : 0}% proven</span>
            </>
          )}
          {busy > 0 && <span className="sb-item is-busy"><span className="spinner" />Running {busy}</span>}
          <span className="sb-gap" />
          <span className="sb-item">{lens === "dev" ? "Dev" : "Product"}</span>
          <span className="sb-item">{project.me.name} · {project.me.role}</span>
          <button type="button" className="sb-item" onClick={() => setPalette(true)}>{mod}K</button>
        </footer>
      </div>
      {palette && <Palette onClose={() => setPalette(false)} />}
    </div>
  );
}

function Palette({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const [index, setIndex] = useState(0);
  const journeys = useData(() => api.journeys(), []);
  const list = useRef<HTMLDivElement>(null);
  const items = useMemo(() => {
    const commands = [
      { label: "New journey", sub: "Record something new", run: () => navigate("/?new=1") },
      { label: "All journeys", sub: "Library", run: () => navigate("/") },
      { label: "Changes", sub: "What changed in the last 60 days", run: () => navigate("/changes") },
      { label: "Screens", sub: "Every page and dialog, to browse and comment on", run: () => navigate("/screens") },
      { label: "Map", sub: "How screens lead to one another", run: () => navigate("/map") },
      { label: "Atlas", sub: "Every control, what it does, and which journey proves it", run: () => navigate("/atlas") },
      { label: "Style", sub: "Colours, type and tokens read from the app", run: () => navigate("/style") },
      { label: "Pages", sub: "What is on each page, by name", run: () => navigate("/pages") },
      { label: "Starting data", sub: "What exists before a journey begins", run: () => navigate("/data") },
      { label: "Review inbox", sub: "Open threads across journeys", run: () => navigate("/inbox") },
      { label: "Settings", sub: "People, GitHub, shortcuts", run: () => navigate("/settings") },
    ];
    const js = (journeys.data ?? []).map((j: JourneySummary) => ({ label: j.name, sub: j.id, status: j.lastRun?.status, run: () => navigate(journeyPath(j.id)) }));
    const needle = q.trim().toLowerCase();
    const all = [...js, ...commands];
    return needle ? all.filter((i) => (i.label + " " + i.sub).toLowerCase().includes(needle)) : all;
  }, [journeys.data, q]);
  useEffect(() => setIndex(0), [q]);
  useEffect(() => list.current?.children[index]?.scrollIntoView({ block: "nearest" }), [index]);
  const go = (i: number) => {
    onClose();
    items[i]?.run();
  };
  return (
    <Dialog title="Find a journey or command" onClose={onClose} bare>
      <div className="palette">
        <label className="palette-input">
          <Search size={17} />
          <input autoFocus placeholder="Find a journey or a command" aria-label="Find a journey or a command" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => {
            if (e.key === "ArrowDown") (e.preventDefault(), setIndex((i) => Math.min(items.length - 1, i + 1)));
            if (e.key === "ArrowUp") (e.preventDefault(), setIndex((i) => Math.max(0, i - 1)));
            if (e.key === "Enter") go(index);
          }} />
          <Kbd>Esc</Kbd>
        </label>
        <div className="palette-list" ref={list} role="listbox">
          {items.map((item, i) => (
            <button key={item.sub + item.label} type="button" role="option" aria-selected={i === index} className={cx(i === index && "is-on")} onMouseMove={() => i !== index && setIndex(i)} onClick={() => go(i)}>
              <span className="palette-mark">{"status" in item ? <StatusDot status={item.status as string | undefined} /> : <CornerDownRight size={14} />}</span>
              <b>{item.label}</b>
              <span>{item.sub}</span>
            </button>
          ))}
          {items.length === 0 && <p className="muted palette-none">Nothing matches “{q}”.</p>}
        </div>
        <footer className="palette-foot"><span><Kbd>↑</Kbd><Kbd>↓</Kbd> to move</span><span><Kbd>↵</Kbd> to open</span></footer>
      </div>
    </Dialog>
  );
}
