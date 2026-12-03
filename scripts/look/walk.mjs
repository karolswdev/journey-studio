// Walks a Studio and pictures each screen. node walk.mjs <base> <keyfile|-> <outPrefix> <width> [paths...]
import { chromium } from "playwright-core";
import fs from "node:fs";
const [base, keyFile, out, width, ...paths] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: Number(width), height: 900 }, colorScheme: process.env.SCHEME ?? "light", reducedMotion: "reduce" });
const page = await ctx.newPage();
const problems = [];
page.on("console", (m) => m.type() === "error" && problems.push(m.text().slice(0, 300)));
page.on("pageerror", (e) => problems.push("pageerror " + String(e).slice(0, 300)));
await page.goto(base + "/");
await page.waitForTimeout(800);
if (keyFile !== "-") {
  await page.screenshot({ path: `${out}-signin.png` });
  await page.getByLabel("Personal key").fill(fs.readFileSync(keyFile, "utf8").trim());
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForTimeout(1500);
}
for (const p of paths) {
  const [route, name] = p.split("::");
  await page.goto(base + route);
  await page.waitForTimeout(Number(process.env.WAIT ?? 2500));
  await page.screenshot({ path: `${out}-${name}.png` });
}
console.log(JSON.stringify(problems, null, 1));
await browser.close();
