// Films the making of a journey as a run of pictures: the only way to see its motion. From packages/journey-studio:
//   node scripts/look/film.mjs <outDir> [everyMs]
// Opens the library, presses New, chooses a page, records, clicks once in the app, and removes the journey again.
// Pictures are named <scene>-NN.png; scripts/look/sheet.mjs lays a scene out on one sheet.
import { chromium } from "playwright-core";
const [out, every = "90"] = process.argv.slice(2);
const base = process.env.BASE ?? "http://127.0.0.1:4777";
const browser = await chromium.launch({ channel: "chrome" });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: process.env.SCHEME ?? "light" })).newPage();
const errs = [];
page.on("pageerror", (e) => errs.push(String(e).slice(0, 300)));
page.on("console", (m) => m.type() === "error" && errs.push(m.text().slice(0, 300)));
const film = async (scene, count, act) => {
  const doing = act?.();
  for (let i = 0; i < count; i++) {
    await page.screenshot({ path: `${out}/${scene}-${String(i).padStart(2, "0")}.png` });
    await page.waitForTimeout(Number(every));
  }
  await doing;
};
await page.goto(base + "/");
await page.waitForTimeout(2500);
await film("open", 8, () => page.getByRole("button", { name: /^New/ }).first().click());
await film("choose", 8, () => page.locator(".nj-card").nth(10).click());
await film("phone", 8, () => page.getByRole("radio", { name: /Phone \(browser\)/ }).click());
await page.getByRole("radio", { name: "Desktop" }).click();
await page.waitForTimeout(600);
await film("find", 8, () => page.getByLabel("Find a page").pressSequentially("set", { delay: 60 }));
await page.getByLabel("Find a page").fill("");
await page.locator(".nj-card").nth(10).click();
await page.getByRole("radio", { name: "Market day" }).click();
await page.getByLabel("What is the person doing?").fill("Zz film of a journey");
await page.waitForTimeout(500);
await film("record", Number(process.env.RECORD ?? 40), () => page.keyboard.press("Meta+Enter"));
console.log(page.url(), JSON.stringify(errs));
await browser.close();
const id = decodeURIComponent(new URL(page.url()).pathname.replace(/^\/[sj]\//, ""));
if (id.includes("zz-film")) await fetch(`${base}/api/journey?id=${encodeURIComponent(id)}`, { method: "DELETE", headers: { origin: base } });
