// node burst.mjs <journey> <row> <out> <count> <everyMs> [startDelay]
import { chromium } from "playwright-core";
const [journey, n, out, count, every, delay] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome" });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errs = []; page.on("pageerror", (e) => errs.push(String(e)));
await page.goto("http://127.0.0.1:4777/s/" + journey);
await page.waitForTimeout(2500);
await page.keyboard.press("Escape");
await page.locator("[data-step]").nth(Number(n)).click();
await page.waitForTimeout(Number(delay ?? 0));
const stage = page.locator(".sb-screen");
for (let i = 0; i < Number(count); i++) {
  await stage.screenshot({ path: `${out}-${String(i).padStart(2, "0")}.png` });
  await page.waitForTimeout(Number(every));
}
console.log(JSON.stringify(errs));
await browser.close();
