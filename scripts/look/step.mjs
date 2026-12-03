// node step.mjs <journey> <stepNumber> <outPrefix> [hoverIndex]
import { chromium } from "playwright-core";
const [journey, n, out, hover] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome" });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
await page.goto("http://127.0.0.1:4777/s/" + journey);
await page.waitForTimeout(2500);
await page.keyboard.press("Escape");
const rows = page.locator("[data-step]"); console.log("rows", await rows.count()); await rows.nth(Number(n)).click();
if (process.env.MID) { await page.waitForTimeout(Number(process.env.MID)); await page.locator(".sb-screen").screenshot({ path: `${out}-mid.png` }); }
await page.waitForTimeout(Number(process.env.WAIT ?? 6000));
const stage = page.locator(".sb-screen");
await stage.screenshot({ path: `${out}-rest.png` });
if (hover !== undefined) {
  const marks = page.locator(".sb-seen");
  console.log("marks", await marks.count());
  await marks.nth(Number(hover)).hover({ force: true });
  await page.waitForTimeout(1200);
  await stage.screenshot({ path: `${out}-hover.png` });
}
await page.screenshot({ path: `${out}-full.png` });
await browser.close();
