#!/usr/bin/env node
// A stand-in for `xcrun simctl` in tests: one booted iPhone, its appearance, screenshots, and a screen recording made
// by ffmpeg from a test picture that ends cleanly on SIGINT, as simctl's does. Every call is written to FAKE_XCRUN_LOG.
import { spawn } from "node:child_process";
import fs from "node:fs";

const args = process.argv.slice(2);
const log = process.env.FAKE_XCRUN_LOG;
const state = process.env.FAKE_XCRUN_STATE;
const note = (what) => log && fs.appendFileSync(log, JSON.stringify({ at: Date.now(), pid: process.pid, args, what }) + "\n");
const read = () => (state && fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, "utf8")) : { appearance: "light" });
const write = (s) => state && fs.writeFileSync(state, JSON.stringify(s));
note("call");

if (args[0] !== "simctl") process.exit(2);
const [, verb, ...rest] = args;
if (verb === "list") {
  process.stdout.write(JSON.stringify({ devices: { "com.apple.CoreSimulator.SimRuntime.iOS-26-5": [{ name: "iPhone 17 Pro Max", udid: "FAKE-UDID", state: "Booted" }] } }));
  process.exit(0);
}
if (verb === "ui" && rest[1] === "appearance") {
  const s = read();
  if (rest[2]) write({ ...s, appearance: rest[2] });
  else process.stdout.write(s.appearance + "\n");
  process.exit(0);
}
if (verb === "io" && rest[1] === "screenshot") {
  const file = rest.at(-1);
  // The same picture each time: the screen is still.
  fs.writeFileSync(file, Buffer.concat([Buffer.from("ffd8ffe000104a464946", "hex"), Buffer.alloc(4000, 7), Buffer.from("ffd9", "hex")]));
  process.exit(0);
}
if (verb === "io" && rest[1] === "recordVideo") {
  const file = rest.at(-1);
  if (process.env.FAKE_XCRUN_RECORD === "fail") {
    process.stderr.write("Error: no display\n");
    process.exit(1);
  }
  // Never says it started, or will not stop when asked: the recorder must still never be left running.
  if (process.env.FAKE_XCRUN_RECORD === "silent" || process.env.FAKE_XCRUN_RECORD === "stubborn") {
    if (process.env.FAKE_XCRUN_RECORD === "stubborn") setTimeout(() => process.stderr.write("Recording started\n"), 100);
    process.on("SIGINT", () => note("SIGINT"));
    setInterval(() => {}, 1000);
  } else {
  const ff = spawn(process.env.FAKE_FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-re", "-f", "lavfi", "-i", "testsrc2=size=220x478:rate=60", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-f", "mov", file], { stdio: ["pipe", "ignore", "inherit"] });
  setTimeout(() => process.stderr.write("Recording started\n"), 150);
  process.on("SIGINT", () => {
    note("SIGINT");
    ff.stdin.write("q");
  });
  ff.on("exit", (code) => {
    note("finished");
    process.exit(code ?? 0);
  });
  }
} else process.exit(0);
