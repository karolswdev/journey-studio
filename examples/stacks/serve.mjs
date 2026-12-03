// Runs one stack's container in the foreground and removes it when told to stop: `node serve.mjs python`.
//
// The Studio stops an app by signalling its command. A bare `docker compose up` that is signalled while the Studio is
// exiting dies with its output pipe and leaves the container running, so this asks compose to take the service down,
// in a process of its own that the signal does not reach. (`down <service>` needs Docker Compose 2.20 or newer.)
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const stack = process.argv[2];
if (!stack) {
  console.error("Which stack? node serve.mjs python | go | dotnet | node");
  process.exit(2);
}
const compose = ["compose", "-f", fileURLToPath(new URL("docker-compose.yml", import.meta.url))];

const up = spawn("docker", [...compose, "up", "--build", stack], { stdio: "inherit" });
up.on("error", (error) => {
  console.error(`Could not run docker: ${error.message}`);
  process.exit(1);
});

let stopping = false;
const down = () => {
  if (stopping) return;
  stopping = true;
  spawn("docker", [...compose, "down", stack], { stdio: "ignore", detached: true }).unref();
};
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, down);

// Also when the container stops by itself (a build that failed, an app that crashed): leave nothing behind.
up.on("exit", (code) => {
  down();
  process.exit(code ?? 0);
});
