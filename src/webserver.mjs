// Starts the project's app when nothing answers at baseURL, like Playwright's webServer.
import { spawn } from "node:child_process";
import { connect } from "node:net";

export async function reachable(url, ms = 1500) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(ms), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

/** Something is listening on the address, whether or not it has answered a request yet. */
export function listening(url, ms = 1000) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const socket = connect({ host: u.hostname, port: Number(u.port) || (u.protocol === "https:" ? 443 : 80) });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(ms, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/**
 * A dev server can take seconds to answer while it compiles, and far longer on a busy machine. Ask a few times
 * before deciding it is down; and when something is already listening, keep waiting for it (up to a minute and a
 * half) instead of deciding it is down, so a second server is never started on top of a slow one.
 */
export async function answering(url) {
  for (const ms of [1500, 3000, 5000]) if (await reachable(url, ms)) return true;
  if (!(await listening(url))) return false;
  const until = Date.now() + 90000;
  while (Date.now() < until) if (await reachable(url, 15000)) return true;
  return false;
}

export async function ensureApp(config, { log = console.log } = {}) {
  if (await answering(config.baseURL)) return () => {};
  const ws = config.webServer;
  if (!ws?.command) return null;
  log(`Starting your app: ${ws.command}`);
  const child = spawn(ws.command, { cwd: ws.cwd ?? config.root, shell: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...ws.env }, detached: process.platform !== "win32" });
  child.unref();
  child.stdout.unref?.();
  child.stderr.unref?.();
  let output = "";
  child.stdout.on("data", (d) => (output = (output + d).slice(-4000)));
  child.stderr.on("data", (d) => (output = (output + d).slice(-4000)));
  let exited = false;
  child.on("exit", () => (exited = true));
  const stop = () => {
    if (exited) return;
    // The command runs in a shell; signal the whole group so the app itself stops too.
    try {
      if (process.platform !== "win32") process.kill(-child.pid, "SIGTERM");
      else child.kill();
    } catch {
      child.kill();
    }
  };
  process.on("exit", stop);
  const until = Date.now() + (ws.timeout ?? 60000);
  while (Date.now() < until) {
    if (exited) throw new Error(`"${ws.command}" exited before the app was reachable.\n${output}`);
    if (await reachable(ws.url ?? config.baseURL)) return stop;
    await new Promise((r) => setTimeout(r, 300));
  }
  stop();
  throw new Error(`The app did not answer at ${config.baseURL} within ${(ws.timeout ?? 60000) / 1000}s.\n${output}`);
}
