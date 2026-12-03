// One WebSocket for the whole app: run progress, file changes, and the live session.
type Listener = (message: any) => void;
type FrameListener = (frame: Blob) => void;

const listeners = new Set<Listener>();
const frameListeners = new Set<FrameListener>();
const statusListeners = new Set<(online: boolean) => void>();
let ws: WebSocket | null = null;
let queue: string[] = [];
let retry = 0;
let online = false;

function connect() {
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws.binaryType = "blob";
  ws.onopen = () => {
    retry = 0;
    setOnline(true);
    for (const m of queue) ws!.send(m);
    queue = [];
  };
  ws.onmessage = (e) => {
    if (typeof e.data !== "string") return void frameListeners.forEach((l) => l(e.data));
    const m = JSON.parse(e.data);
    if (m.t === "ui") return void newBuild(m.build);
    listeners.forEach((l) => l(m));
  };
  ws.onclose = () => {
    setOnline(false);
    listeners.forEach((l) => l({ t: "disconnected" }));
    setTimeout(connect, Math.min(5000, 400 * 2 ** retry++));
  };
}
// A tab keeps running the build it loaded. When the Studio says a newer one is on disk, the tab takes it: at once when
// nothing would be lost, otherwise the next time it goes somewhere (stale() is asked by navigate) or is left alone.
const mine = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute("src") ?? "";
let behind = false;
function newBuild(build: string) {
  // Only a built Studio has builds to compare; one reload per build, so a page that cannot get it does not spin.
  if (!mine.startsWith("/assets/") || !build || build === mine || sessionStorage.getItem("js-ui") === build) return;
  behind = true;
  const take = () => {
    if (busy()) return;
    sessionStorage.setItem("js-ui", build);
    location.reload();
  };
  take();
  document.addEventListener("visibilitychange", take);
  window.addEventListener("blur", take);
}
/** Something a reload would throw away: words being typed, a dialog half filled, the app open for recording. */
const busy = () => !!document.querySelector(".dialog, .is-live, .chip.is-rec") || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "") || location.search.includes("record=");
/** Whether a newer build is waiting: going to another screen then loads it instead of only changing the address. */
export const stale = () => behind;

function setOnline(v: boolean) {
  online = v;
  statusListeners.forEach((l) => l(v));
}

export const socket = {
  open() {
    if (!ws) connect();
  },
  send(message: Record<string, unknown>) {
    const text = JSON.stringify(message);
    if (ws?.readyState === 1) ws.send(text);
    else if (message.t !== "mouse" && message.t !== "key") queue.push(text);
  },
  on(fn: Listener) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  onFrame(fn: FrameListener) {
    frameListeners.add(fn);
    return () => void frameListeners.delete(fn);
  },
  onStatus(fn: (online: boolean) => void) {
    statusListeners.add(fn);
    fn(online);
    return () => void statusListeners.delete(fn);
  },
};
