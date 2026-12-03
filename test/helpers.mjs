import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, loadPlaywright } from "../src/config.mjs";
import { reachable } from "../src/webserver.mjs";

export const DEMO = fileURLToPath(new URL("../examples/demo/", import.meta.url));
process.env.JOURNEY_BROWSER_CHANNEL ??= process.env.CI ? "" : "chrome";

/** A throwaway copy of the demo project, so tests never touch the checked-in journeys. */
export async function project(port = 4400, extra = "") {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "journey-studio-test-"));
  await fs.cp(path.join(DEMO, "journeys"), path.join(dir, "journeys"), { recursive: true });
  const source = await fs.readFile(path.join(DEMO, "journey.config.mjs"), "utf8");
  await fs.writeFile(path.join(dir, "journey.config.mjs"), source.replace('from "journey-studio"', `from ${JSON.stringify(new URL("../src/index.mjs", import.meta.url).href)}`).replace("http://127.0.0.1:4400", `http://127.0.0.1:${port}`).replace(/webServer:.*\n/, extra ? extra + "\n" : ""));
  const config = await loadConfig(dir);
  return { dir, config, pw: loadPlaywright(fileURLToPath(new URL("..", import.meta.url))), remove: () => fs.rm(dir, { recursive: true, force: true }) };
}

export async function demoApp(port = 4400) {
  const child = spawn(process.execPath, [path.join(DEMO, "server.mjs")], { env: { ...process.env, PORT: String(port) }, stdio: "ignore" });
  for (let i = 0; i < 50 && !(await reachable(`http://127.0.0.1:${port}`, 300)); i++) await new Promise((r) => setTimeout(r, 100));
  return () => child.kill();
}
