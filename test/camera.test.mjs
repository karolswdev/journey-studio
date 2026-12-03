// What a page is told when it asks for the camera depends on the machine unless the project says: a machine with no
// camera answers "not found", one with a camera and nobody to ask answers "not allowed". `browser.camera` makes it one
// answer everywhere, so a journey through a scanner sees the same screen on a laptop and in CI.
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, test } from "node:test";
import { cameraOf, launchBrowser, newContext } from "../src/runner.mjs";
import { project } from "./helpers.mjs";

const PORT = 4479;
let server, p;

before(async () => {
  server = http.createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Scanner</title><h1>Scanner</h1>"));
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
  p = await project(PORT);
});
after(async () => {
  server?.close();
  await p?.remove();
});

/** Opens the page the way a run does and asks for the camera, as an app's scanner would. */
async function ask(camera) {
  const config = { ...p.config, browser: { ...p.config.browser, camera } };
  const browser = await launchBrowser(config, p.pw);
  try {
    const { context } = await newContext(browser, config);
    const page = await context.newPage();
    await page.goto("/");
    return await page.evaluate(async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        const tracks = stream.getVideoTracks().length;
        stream.getTracks().forEach((t) => t.stop());
        return { tracks };
      } catch (error) {
        return { error: error.name };
      }
    });
  } finally {
    await browser.close();
  }
}

test("a project can have every page refused the camera, whatever the machine has", async () => {
  assert.deepEqual(await ask("denied"), { error: "NotAllowedError" });
});

test("a project can hand every page a stand-in camera", async () => {
  assert.deepEqual(await ask("fake"), { tracks: 1 });
});

test("left unsaid nothing is changed, and a word that is not a choice is refused in plain words", () => {
  assert.deepEqual(cameraOf({ browser: {} }), { args: [], permissions: [] });
  assert.deepEqual(cameraOf({}), { args: [], permissions: [] });
  assert.throws(() => cameraOf({ browser: { camera: "broken" } }), /can be "denied".*or "fake"/);
});
