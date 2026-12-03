// Lays the pictures of one filmed scene out on a single sheet, in order, each with its number.
//   node scripts/look/sheet.mjs <dir> <scene> [columns] [everyNth] [crop: x,y,w,h in the picture's pixels]
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
const [dir, scene, cols = "4", nth = "1", crop] = process.argv.slice(2);
const files = fs.readdirSync(dir).filter((f) => new RegExp(`^${scene}-\\d+\\.png$`).test(f)).sort().filter((_, i) => i % Number(nth) === 0);
const [x, y, w, h] = (crop ?? "0,0,1440,900").split(",").map(Number);
const cell = Math.floor(2000 / Number(cols));
const k = cell / w;
const html = `<body style="margin:0;display:grid;align-content:start;grid-template-columns:repeat(${cols},${cell}px);background:#fff;font:11px monospace">${files.map((f) => `<div style="position:relative;width:${cell - 4}px;height:${Math.round(h * k) - 4}px;margin:2px;overflow:hidden;outline:1px solid #ccc"><img src="data:image/png;base64,${fs.readFileSync(path.resolve(dir, f)).toString("base64")}" style="position:absolute;left:${-x * k}px;top:${-y * k}px;width:${1440 * k}px"><b style="position:absolute;left:0;top:0;background:#000;color:#fff;padding:1px 4px">${f.match(/(\d+)\.png/)[1]}</b></div>`).join("")}</body>`;
const browser = await chromium.launch({ channel: "chrome" });
const page = await (await browser.newContext({ viewport: { width: 2000, height: 800 } })).newPage();
await page.setContent(html, { waitUntil: "load" });
await page.screenshot({ path: `${dir}/${scene}.sheet.png`, fullPage: true });
await browser.close();
console.log(files.length, "pictures ->", `${dir}/${scene}.sheet.png`);
