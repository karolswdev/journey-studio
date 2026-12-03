// One shop in several stacks (examples/stacks): the same scenarios and journeys pass against each app, which is what
// docs/APP-CONTRACT.md promises. Each app runs in its container, as it is delivered; without Docker the stacks are
// skipped, saying so. With JOURNEY_NATIVE=1 each runs with its own toolchain, and a stack whose toolchain is missing is
// skipped. The Studio and each app share the service token the stack's config gives them ("example-token").
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

process.env.JOURNEY_BROWSER_CHANNEL ??= process.env.CI ? "" : "chrome";

const BIN = fileURLToPath(new URL("../bin/journey-studio.mjs", import.meta.url));
const STACKS = fileURLToPath(new URL("../examples/stacks/", import.meta.url));
const cli = (args, cwd) => new Promise((resolve) => execFile(process.execPath, [BIN, ...args], { cwd, env: { ...process.env, NO_COLOR: "1" }, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => resolve({ code: error ? (error.code ?? 1) : 0, out: stdout + stderr })));

const NATIVE = process.env.JOURNEY_NATIVE === "1";
const COMPOSE = ["compose", "-f", path.join(STACKS, "docker-compose.yml")];
const onPath = (tool) => (process.env.PATH ?? "").split(path.delimiter).some((dir) => dir && ["", ".exe", ".cmd"].some((ext) => fs.existsSync(path.join(dir, tool + ext))));
const dockerRuns = () => {
  try {
    execFileSync("docker", ["info"], { stdio: "ignore", timeout: 20000 });
    return true;
  } catch {
    return false;
  }
};
const noDocker = NATIVE || dockerRuns() ? false : "Docker is not running (docker info failed); JOURNEY_NATIVE=1 runs the stacks without it";
const docker = (args, env = {}) => new Promise((resolve) => execFile("docker", [...COMPOSE, ...args], { env: { ...process.env, ...env }, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => resolve({ code: error ? (error.code ?? 1) : 0, out: stdout + stderr })));
/** Removes every container of the examples' own compose project, and nothing else. */
const down = () => (NATIVE || noDocker ? null : docker(["down", "--remove-orphans"]));

const stacks = [
  { dir: "python", tool: "python3", port: 4481, command: "python3 app.py" },
  { dir: "go", tool: "go", port: 4482, command: "go run ." },
  { dir: "dotnet", tool: "dotnet", port: 4483, command: "dotnet run --urls http://127.0.0.1:4483" },
  { dir: "node", tool: "node", port: 4484, command: "node server.mjs" },
];
const skipped = ({ tool }) => (NATIVE ? (onPath(tool) ? false : `${tool} is not on the PATH`) : noDocker);

/**
 * Stops what listens on a stack's port after a native run: the app outlives its command when that starts another
 * process (go run, dotnet run). Only listeners (this process holds a connection to the port after a fetch), and only
 * the examples' own ports: other tests of the suite have apps on ports of their own.
 */
const free = (port) => {
  if (!NATIVE || !stacks.some((s) => s.port === port)) return;
  let pids = [];
  try {
    pids = execFileSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter((pid) => pid && Number(pid) !== process.pid);
  } catch {
    return; // nothing listens there
  }
  for (const pid of pids) {
    try {
      process.kill(Number(pid), "SIGKILL");
    } catch {}
  }
};

/**
 * Starts a stack's app by itself, with the given service token or with none (an empty JOURNEY_TOKEN is no token),
 * and waits until it answers.
 */
async function started({ dir, port, command }, token) {
  const env = { JOURNEY_TOKEN: token ?? "" };
  let child = null;
  if (NATIVE) {
    free(port);
    child = spawn(command, { cwd: path.join(STACKS, dir), shell: true, stdio: "ignore", env: { ...process.env, ...env, PORT: String(port) } });
  } else {
    await down();
    const up = await docker(["up", "--build", "--detach", dir], env);
    assert.equal(up.code, 0, up.out);
  }
  const stop = async () => {
    child?.kill();
    free(port);
    await down();
  };
  const address = `http://127.0.0.1:${port}/__scenario`;
  const ask = (headers = {}) => fetch(address, { headers, signal: AbortSignal.timeout(5000) }).then((r) => r.status);
  for (const until = Date.now() + 180000; Date.now() < until; await new Promise((r) => setTimeout(r, 300))) {
    if (await ask().then(() => true, () => false)) return { ask, stop };
    if (child && child.exitCode !== null) break;
  }
  await stop();
  throw new Error(`The ${dir} app did not answer at ${address}.`);
}

after(down);

// One after another: tests in a file run in the order written, and each stack has its own port.
for (const stack of stacks) {
  test(`the shop's journeys pass against the ${stack.dir} app`, { skip: skipped(stack), timeout: 900000 }, async () => {
    free(stack.port); // a stale app from an earlier run would be used as it is
    await down();
    try {
      // --fresh: a result that passed on this same checkout would otherwise be kept, and nothing would run.
      const r = await cli(["run", "--fresh"], path.join(STACKS, stack.dir));
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, /\b4 passed\b/, r.out);
    } finally {
      free(stack.port);
      await down();
    }
  });
}

// The address is the app's to guard: it does not exist without a service token, and answers nobody who lacks it.
for (const stack of stacks) {
  test(`the ${stack.dir} app's scenario address needs the service token, and is gone without one`, { skip: skipped(stack), timeout: 900000 }, async () => {
    let app = await started(stack, "t");
    try {
      assert.equal(await app.ask(), 401, "no header");
      assert.equal(await app.ask({ authorization: "Bearer wrong" }), 401, "another token");
      assert.equal(await app.ask({ authorization: "Bearer t" }), 200, "the service token");
    } finally {
      await app.stop();
    }
    app = await started(stack, null);
    try {
      assert.equal(await app.ask({ authorization: "Bearer t" }), 404, "no token configured, so no address");
    } finally {
      await app.stop();
    }
  });
}
