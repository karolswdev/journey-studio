// Pictures the new-journey dialog (or the screen at ROUTE). node scripts/look/new.mjs <outPrefix> [width] [height]
// Takes: at rest, with a page pointed at, narrowed by typing, and at phone size. SCHEME=dark for the dark theme.
import { chromium } from "playwright-core";
const [out, width = "1440", height = "900"] = process.argv.slice(2);
const base = process.env.BASE ?? "http://127.0.0.1:4777";
const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: Number(width), height: Number(height) }, colorScheme: process.env.SCHEME ?? "light", deviceScaleFactor: 2 });
const page = await ctx.newPage();
const problems = [];
page.on("console", (m) => m.type() === "error" && problems.push(m.text().slice(0, 300)));
page.on("pageerror", (e) => problems.push("pageerror " + String(e).slice(0, 300)));
await page.goto(base + (process.env.ROUTE ?? "/?new=1"));
await page.waitForTimeout(2500);
await page.screenshot({ path: `${out}-rest.png` });
for (const step of (process.env.STEPS ?? "").split(";;").filter(Boolean)) {
  const [name, code] = step.split("::");
  await new Function("page", `return (async () => { ${code} })()`)(page);
  await page.waitForTimeout(Number(process.env.WAIT ?? 900));
  await page.screenshot({ path: `${out}-${name}.png` });
}
console.log(JSON.stringify(problems, null, 1));
await browser.close();
