#!/usr/bin/env node
import { main } from "../src/cli.mjs";

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 20 || (major === 20 && minor < 11)) {
  console.error(`Journey Studio needs Node 20.11 or newer. You have ${process.versions.node}.`);
  process.exit(1);
}
const argv = process.argv.slice(2);
// The interaction atlas reads runs and scans and opens nothing, so it has a small command of its own.
if (argv.find((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1] === "--cwd")) === "atlas") {
  const { atlasMain } = await import("../src/atlas-cli.mjs");
  const at = argv.indexOf("atlas");
  await atlasMain([...argv.slice(0, at), ...argv.slice(at + 1)]);
  process.stdout.write("", () => process.exit(process.exitCode ?? 0));
} else await main(argv);
