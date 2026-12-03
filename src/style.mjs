// The app's look, read from the app itself: the design tokens it declares (custom properties on the root: colours,
// sizes, radii, shadows, timings) and the type it actually sets, in light and in dark. Nothing is written by hand,
// so the page a designer reads is the app as it is today. A project adds its own words (principles, a brand guide)
// as Markdown files named in the config.
import fs from "node:fs/promises";
import path from "node:path";
import { newContext } from "./runner.mjs";
import { begin } from "./setups.mjs";

/** Runs in the page. */
function collect() {
  const root = document.documentElement;
  const names = new Set();
  const visit = (rules) => {
    for (const rule of rules) {
      if (rule.cssRules && !rule.selectorText) visit(rule.cssRules);
      if (!rule.style || !rule.selectorText || !/(^|,)\s*(:root|html|body|\.dark|\.light|\[data-theme[^\]]*\])\s*(,|$)/.test(rule.selectorText)) continue;
      for (const prop of rule.style) if (prop.startsWith("--")) names.add(prop);
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      visit(sheet.cssRules);
    } catch {}
  }
  const computed = getComputedStyle(root);
  const tokens = [];
  for (const name of [...names].sort()) {
    const raw = computed.getPropertyValue(name).trim();
    if (!raw || raw.length > 300) continue;
    let kind = "other", value = raw;
    // A colour is one the browser reads as such, or the bare "hue saturation lightness" some systems store to wrap in hsl() later.
    if (CSS.supports("color", raw) && !/^(inherit|initial|unset|currentcolor|transparent)$/i.test(raw)) kind = "color";
    else if (/^[\d.]+(deg)?\s+[\d.]+%\s+[\d.]+%$/.test(raw)) (kind = "color"), (value = `hsl(${raw})`);
    else if (/^-?[\d.]+(px|rem|em)$/.test(raw)) kind = /radius|round/i.test(name) ? "radius" : /font|text|leading|size/i.test(name) && !/spac/i.test(name) ? "size" : "length";
    else if (/^[\d.]+m?s$/.test(raw)) kind = "duration";
    else if (/shadow/i.test(name) && /\d/.test(raw)) kind = "shadow";
    else if (/font/i.test(name) && /[a-z]/i.test(raw) && !/^\d/.test(raw)) kind = "font";
    else if (/ease|bezier|steps\(/i.test(raw)) kind = "easing";
    tokens.push({ name, kind, value, raw });
  }
  // The type actually on screen: each distinct family, size and weight, with a few of its words.
  const type = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(), seen = 0; n && seen < 4000; n = walker.nextNode(), seen++) {
    const text = n.textContent.replace(/\s+/g, " ").trim();
    const el = n.parentElement;
    if (text.length < 2 || !el || el.closest("script,style,noscript,svg,nextjs-portal")) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") continue;
    const family = cs.fontFamily.split(",")[0].replace(/["']/g, "").trim();
    const key = `${family}|${Math.round(parseFloat(cs.fontSize))}|${cs.fontWeight}`;
    const hit = type.get(key) ?? type.set(key, { family, size: Math.round(parseFloat(cs.fontSize)), weight: Number(cs.fontWeight) || 400, lineHeight: cs.lineHeight, spacing: cs.letterSpacing, stack: cs.fontFamily, uses: 0, sample: "" }).get(key);
    hit.uses++;
    if (text.length > hit.sample.length && text.length <= 60) hit.sample = text;
  }
  return { tokens, type: [...type.values()] };
}

export function createStyle(config) {
  const file = path.join(config.dataPath, "style.json");
  const docs = async () => {
    const out = [];
    for (const d of config.reference?.docs ?? []) {
      const at = path.resolve(config.root, String(d.file ?? ""));
      try {
        out.push({ title: String(d.title ?? path.basename(at)), file: path.relative(config.root, at), text: (await fs.readFile(at, "utf8")).slice(0, 200_000) });
      } catch {
        out.push({ title: String(d.title ?? d.file), file: String(d.file), text: "", problem: "This file could not be read." });
      }
    }
    return out;
  };
  return {
    async get() {
      let read = null;
      try {
        read = JSON.parse(await fs.readFile(file, "utf8"));
      } catch {}
      return { read, docs: await docs(), links: (config.reference?.links ?? []).map((l) => ({ title: String(l.title ?? l.url), url: String(l.url ?? "") })) };
    },
    /** Opens a few pages of the app in light and in dark and writes down what it finds. */
    async read(pw, browser, { setup, addresses = ["/"] } = {}) {
      const once = async (scheme) => {
        const { context, viewport } = await newContext(browser, { ...config, browser: { ...config.browser, colorScheme: scheme } }, Object.keys(config.viewports)[0]);
        const page = await context.newPage();
        const made = await begin(config, setup, { context, page, viewport });
        const tokens = new Map(), type = new Map();
        try {
          for (const address of addresses.slice(0, 5)) {
            await page.goto(config.baseURL + address, { waitUntil: "load" }).catch(() => {});
            await page.waitForTimeout(1200);
            // Apps switch theme by a class or an attribute as often as by the system setting: all three are set.
            if (scheme === "dark") await page.evaluate(() => (document.documentElement.classList.add("dark"), document.documentElement.setAttribute("data-theme", "dark"))).then(() => page.waitForTimeout(300)).catch(() => {});
            const got = await page.evaluate(collect).catch(() => null);
            if (!got) continue;
            for (const t of got.tokens) if (!tokens.has(t.name)) tokens.set(t.name, t);
            for (const t of got.type) {
              const key = `${t.family}|${t.size}|${t.weight}`;
              const hit = type.get(key);
              if (hit) (hit.uses += t.uses), (hit.sample ||= t.sample);
              else type.set(key, t);
            }
          }
        } finally {
          await made.cleanup();
          await context.close().catch(() => {});
        }
        return { tokens: [...tokens.values()], type: [...type.values()] };
      };
      const light = await once("light");
      const dark = await once("dark");
      const darkOf = new Map(dark.tokens.map((t) => [t.name, t.value]));
      const read = {
        at: Date.now(),
        addresses: addresses.slice(0, 5),
        tokens: light.tokens.map((t) => ({ ...t, ...(darkOf.has(t.name) && darkOf.get(t.name) !== t.value ? { dark: darkOf.get(t.name) } : {}) })),
        type: light.type.sort((a, b) => b.size - a.size || b.weight - a.weight || b.uses - a.uses).slice(0, 40),
      };
      await fs.mkdir(config.dataPath, { recursive: true });
      await fs.writeFile(file, JSON.stringify(read));
      return read;
    },
  };
}
