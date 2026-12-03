// The downloaded review opens offline. Its only reliable dimensions may be in the photos themselves.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { launchBrowser } from "../src/runner.mjs";
import { shareFile } from "../src/share.mjs";
import { project } from "./helpers.mjs";

test("an offline review fits each recorded orientation and keeps pins on the image", async (t) => {
  const p = await project();
  t.after(() => p.remove());
  const browser = await launchBrowser(p.config, p.pw);
  t.after(() => browser.close());
  const page = await browser.newPage();
  for (const [file, width, height] of [["phone.jpg", 390, 844], ["sideways.jpg", 844, 390]]) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: path.join(p.dir, file) });
  }
  const html = await shareFile({
    config: { ...p.config, viewports: { device: { width: 0, height: 0, label: "iPhone" } } },
    id: "rotate", journey: { name: "Rotate", start: "/", steps: [{ id: "rotated", action: "goto", url: "/recipe" }] },
    shots: { viewport: "device", start: { file: "phone.jpg" }, steps: { rotated: { file: "sideways.jpg" } } },
    shotPath: (file) => path.join(p.dir, file),
    threads: [{ n: 1, step: "rotated", status: "open", mark: { kind: "pin", x: .25, y: .75 }, body: "Check this", author: "Cook" }],
  });
  await fs.writeFile(path.join(p.dir, "review.html"), html);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(pathToFileURL(path.join(p.dir, "review.html")).href);
  async function matchesImage(selector, width, height) {
    await page.waitForFunction(({ selector, width, height }) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect && rect.width > 0 && Math.abs(rect.width - rect.height * width / height) <= 1;
    }, { selector, width, height });
  }
  await matchesImage(".screen", 390, 844);
  await matchesImage(".thumb", 390, 844);
  assert.ok((await page.locator(".screen").boundingBox()).width <= 390);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await matchesImage(".screen", 844, 390);
  await page.setViewportSize({ width: 844, height: 390 });
  await matchesImage(".screen", 844, 390);
  assert.ok((await page.locator(".screen").boundingBox()).width > 400, "a sideways host has room to read");
  const pin = await page.locator(".pin").evaluate(el => ({ x: parseFloat(getComputedStyle(el).left), y: parseFloat(getComputedStyle(el).top) }));
  const screen = await page.locator(".screen").boundingBox();
  assert.ok(Math.abs(pin.x - screen.width * .25) <= 1 && Math.abs(pin.y - screen.height * .75) <= 1);
});
