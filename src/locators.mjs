// Turns a stored locator ({ role, name } | { testId } | { label } | ...) into a Playwright locator,
// and proposes the most durable locator for an element someone pointed at.

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A name that may wear a count: "Dashboard" finds "Dashboard" and "Dashboard 2", and not "Back to dashboard". */
const countedName = (name) => new RegExp(`^\\s*${escaped(name.trim())}(\\s+\\d+\\+?)?\\s*$`, "i");

export function toLocator(scope, spec, config = {}) {
  if (spec.ref && !["testId", "role", "label", "placeholder", "text", "altText", "title", "css"].some((k) => spec[k] !== undefined))
    throw new Error(`“${spec.ref}” is not declared. Add it under Pages, or pick the element again.`);
  const root = spec.within ? toLocator(scope, spec.within, config) : scope;
  const exact = spec.exact !== false;
  let l;
  if (spec.testId !== undefined) {
    const attr = config.testIdAttribute ?? "data-testid";
    l = root.locator(`[${attr}=${JSON.stringify(spec.testId)}]`);
  } else if (spec.role !== undefined)
    l = root.getByRole(spec.role, spec.name !== undefined ? (spec.counted ? { name: countedName(spec.name) } : { name: spec.name, exact }) : {});
  else if (spec.label !== undefined) l = root.getByLabel(spec.label, { exact });
  else if (spec.placeholder !== undefined) l = root.getByPlaceholder(spec.placeholder, { exact });
  else if (spec.text !== undefined) l = root.getByText(spec.text, { exact });
  else if (spec.altText !== undefined) l = root.getByAltText(spec.altText, { exact });
  else if (spec.title !== undefined) l = root.getByTitle(spec.title, { exact });
  else l = root.locator(spec.css);
  return spec.nth !== undefined ? l.nth(spec.nth) : l;
}

/** The same locator as Playwright code, for the exported spec and the inspector. */
export function locatorCode(spec, config = {}, base = "page") {
  const root = spec.within ? locatorCode(spec.within, config, base) : base;
  const q = JSON.stringify;
  const opt = (extra = {}) => {
    const o = { ...extra, ...(spec.exact === false ? {} : { exact: true }) };
    return Object.keys(o).length ? `, ${q(o).replace(/"(\w+)":/g, "$1: ")}` : "";
  };
  let code;
  if (spec.testId !== undefined)
    code =
      (config.testIdAttribute ?? "data-testid") === "data-testid"
        ? `${root}.getByTestId(${q(spec.testId)})`
        : `${root}.locator(${q(`[${config.testIdAttribute}=${q(spec.testId)}]`)})`;
  else if (spec.role !== undefined)
    code = `${root}.getByRole(${q(spec.role)}${spec.name === undefined ? "" : spec.counted ? `, { name: ${countedName(spec.name)} }` : opt({ name: spec.name })})`;
  else if (spec.label !== undefined) code = `${root}.getByLabel(${q(spec.label)}${opt()})`;
  else if (spec.placeholder !== undefined) code = `${root}.getByPlaceholder(${q(spec.placeholder)}${opt()})`;
  else if (spec.text !== undefined) code = `${root}.getByText(${q(spec.text)}${opt()})`;
  else if (spec.altText !== undefined) code = `${root}.getByAltText(${q(spec.altText)}${opt()})`;
  else if (spec.title !== undefined) code = `${root}.getByTitle(${q(spec.title)}${opt()})`;
  else code = `${root}.locator(${q(spec.css)})`;
  return spec.nth !== undefined ? `${code}.nth(${spec.nth})` : code;
}

/**
 * Runs in the page. Finds what is under a point and describes it well enough to build locators.
 * `mode` "act" climbs to the control a person would say they clicked; "see" keeps the exact element.
 * The element is parked on window.__jsTarget so candidates can be verified against it.
 */
export function inspectPoint({ x, y, mode, testIdAttribute, climb }) {
  const INTERACTIVE =
    'button,a[href],input,select,textarea,summary,label,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="checkbox"],[role="switch"],[role="radio"],[role="option"],[role="combobox"],[role="treeitem"],[contenteditable=""],[contenteditable="true"]';
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot?.elementFromPoint(x, y) && el.shadowRoot.elementFromPoint(x, y) !== el)
    el = el.shadowRoot.elementFromPoint(x, y);
  if (!el || el === document.documentElement || el === document.body) return null;
  let interactive = true;
  if (mode === "act") {
    const control = el.closest(INTERACTIVE);
    if (control) el = control;
    else {
      // A div with a click handler: climb to the element that actually shows the hand cursor.
      let hand = null;
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        if (getComputedStyle(n).cursor !== "pointer") break;
        hand = n;
      }
      if (hand) el = hand;
      else interactive = el.hasAttribute("tabindex") || el.hasAttribute("onclick");
    }
    if (el.tagName === "LABEL" && el.control) el = el.control;
  }
  for (let i = 0; i < (climb || 0) && el.parentElement && el.parentElement !== document.body; i++)
    el = el.parentElement;
  window.__jsTarget = el;
  return { ...window.__jsDescribe(el, testIdAttribute), interactive };
}

/** Runs in the page: describes window.__jsTarget or the focused element. Installed once per document. */
export function installDescribe() {
  if (window.__jsDescribe) return;
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const implicitRole = (el) => {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit.split(" ")[0];
    const tag = el.tagName;
    if (tag === "BUTTON" || tag === "SUMMARY") return "button";
    if (tag === "A" && el.hasAttribute("href")) return "link";
    if (tag === "SELECT") return el.multiple || el.size > 1 ? "listbox" : "combobox";
    if (tag === "TEXTAREA") return "textbox";
    if (tag === "IMG") return el.getAttribute("alt") === "" ? null : "img";
    if (/^H[1-6]$/.test(tag)) return "heading";
    if (tag === "INPUT") {
      const t = (el.getAttribute("type") || "text").toLowerCase();
      if (t === "checkbox") return "checkbox";
      if (t === "radio") return "radio";
      if (["button", "submit", "reset", "image"].includes(t)) return "button";
      if (t === "range") return "slider";
      if (t === "number") return "spinbutton";
      if (t === "search") return "searchbox";
      if (["text", "email", "tel", "url"].includes(t)) return el.hasAttribute("list") ? "combobox" : "textbox";
      return null;
    }
    if (tag === "LI") return "listitem";
    if (tag === "TR") return "row";
    if (tag === "ARTICLE") return "article";
    if (tag === "DIALOG") return "dialog";
    if (tag === "NAV") return "navigation";
    return null;
  };
  const labelText = (el) => {
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = clean(by.split(/\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" "));
      if (t) return t;
    }
    if (el.labels?.length) return clean([...el.labels].map((l) => l.textContent).join(" "));
    return "";
  };
  const ownText = (el) => clean(el.innerText ?? el.textContent);
  const name = (el, role) => {
    const aria = clean(el.getAttribute("aria-label"));
    if (aria) return aria;
    const label = labelText(el);
    if (label) return label;
    if (el.tagName === "INPUT" && ["button", "submit", "reset"].includes(el.type)) return clean(el.value);
    if (el.tagName === "IMG") return clean(el.getAttribute("alt"));
    if (["button", "link", "tab", "menuitem", "option", "heading", "checkbox", "switch", "radio", "treeitem", "menuitemcheckbox", "menuitemradio"].includes(role)) {
      const t = ownText(el);
      if (t) return t;
      const img = el.querySelector("img[alt]");
      if (img && clean(img.alt)) return clean(img.alt);
    }
    return clean(el.getAttribute("title"));
  };
  const cssPath = (el) => {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && n !== document.documentElement; n = n.parentElement) {
      // Ids with digits or odd punctuation are usually generated (radix-_r_1o_, :r3:) and change between loads.
      if (n.id && /^[A-Za-z][A-Za-z-]*$/.test(n.id) && document.querySelectorAll("#" + CSS.escape(n.id)).length === 1) {
        parts.unshift("#" + CSS.escape(n.id));
        break;
      }
      const nm = n.getAttribute("name");
      if (nm && ["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(n.tagName)) {
        parts.unshift(`${n.tagName.toLowerCase()}[name=${JSON.stringify(nm)}]`);
        if (document.querySelectorAll(parts.join(" > ")).length === 1) break;
        continue;
      }
      let part = n.tagName.toLowerCase();
      const same = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName) : [];
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(n) + 1})`;
      parts.unshift(part);
      if (parts.length > 6) break;
    }
    return parts.join(" > ");
  };
  window.__jsDescribe = (el, testIdAttribute) => {
    const attr = testIdAttribute || "data-testid";
    const role = implicitRole(el);
    const r = el.getBoundingClientRect();
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || "").toLowerCase();
    const editable =
      el.isContentEditable ||
      tag === "textarea" ||
      (tag === "input" && !["checkbox", "radio", "button", "submit", "reset", "file", "image", "range", "color"].includes(type));
    const text = ownText(el);
    // The nearest ancestor that can scope a repeated control: "Use" inside the Strawberries card.
    const scopes = [];
    for (let p = el.parentElement, depth = 0; p && p !== document.body && depth < 12; p = p.parentElement, depth++) {
      const tid = p.getAttribute(attr);
      const prole = implicitRole(p);
      if (tid) scopes.push({ testId: tid });
      else if (["listitem", "row", "article", "dialog", "group", "region", "form"].includes(prole)) {
        const pn = clean(p.getAttribute("aria-label")) || labelText(p);
        if (pn) scopes.push({ role: prole, name: pn });
      }
      if (scopes.length >= 3) break;
    }
    return {
      tag,
      type,
      role,
      name: role ? name(el, role).slice(0, 200) : "",
      testId: el.getAttribute(attr) || "",
      // Nothing in it to read at all (an icon alone). A card full of words is not nameless, only unlabelled.
      blank: !(el.innerText || el.value || "").trim(),
      label: labelText(el).slice(0, 200),
      placeholder: clean(el.getAttribute("placeholder")),
      altText: tag === "img" ? clean(el.getAttribute("alt")) : "",
      title: clean(el.getAttribute("title")),
      // Text a person would read as one phrase. A container's combined text ("Milk 1 item Running low…") is not that.
      text: text.length <= 160 && !/\n/.test((el.innerText ?? "").trim()) ? text : "",
      fullText: text.slice(0, 400),
      css: cssPath(el),
      scopes,
      editable,
      secret: type === "password" || /password/.test(el.getAttribute("autocomplete") || ""),
      select: tag === "select" ? [...el.options].map((o) => ({ value: o.value, label: clean(o.label), selected: o.selected, disabled: o.disabled })) : null,
      checked: tag === "input" && (type === "checkbox" || type === "radio") ? el.checked : null,
      value: "value" in el && typeof el.value === "string" ? el.value : el.isContentEditable ? text : null,
      box: { x: r.x, y: r.y, width: r.width, height: r.height },
      viewport: { width: innerWidth, height: innerHeight },
      disabled: !!el.disabled || el.getAttribute("aria-disabled") === "true",
    };
  };
}

/** Most durable first: what a person would call it, then test ids, then structure. */
export function candidates(d) {
  const out = [];
  const push = (spec) => {
    if (!out.some((o) => JSON.stringify(o) === JSON.stringify(spec))) out.push(spec);
  };
  if (d.testId) push({ testId: d.testId });
  // "Dashboard 2" is the Dashboard link wearing a badge. A count at the end of a name changes with the data, so the
  // control is found by the words before it, with or without a count.
  const counted = d.role && /^(\D{3,}?)\s+\d+\+?$/.exec(d.name ?? "");
  if (counted) push({ role: d.role, name: counted[1].trim(), counted: true });
  if (d.role && d.name) push({ role: d.role, name: d.name });
  if (d.label && d.editable) push({ label: d.label });
  if (d.placeholder) push({ placeholder: d.placeholder });
  if (d.altText) push({ altText: d.altText });
  if (d.text && !d.editable) push({ text: d.text });
  if (d.title) push({ title: d.title });
  const direct = [...out];
  for (const scope of d.scopes ?? []) for (const spec of direct) if (!spec.testId) push({ ...spec, within: scope });
  if (d.role && !d.name) push({ role: d.role });
  if (d.css) push({ css: d.css });
  return out;
}

const points = (l) => (l.label ? 0 : l.role && l.name ? (l.counted ? 0.9 : 1) : l.testId ? 2 : l.placeholder ? 3 : l.text ? 4 : l.altText || l.title ? 5 : l.role ? 8 : 9) + (l.within ? 2 : 0);

/**
 * Picks locators that resolve to exactly the pointed-at element. Returns them best first.
 * When a good description matches several elements, it is kept with a position ("3rd Use button").
 */
export async function resolveLocators(page, description, config = {}) {
  const found = [];
  const ambiguous = [];
  for (const spec of candidates(description)) {
    try {
      const loc = toLocator(page, spec, config);
      const count = await loc.count();
      if (count === 1) {
        if (await loc.evaluate((el) => el === window.__jsTarget)) found.push(spec);
      } else if (count > 1 && count <= 50 && !spec.css && !spec.within) {
        const index = await loc.evaluateAll((els) => els.indexOf(window.__jsTarget));
        if (index >= 0) ambiguous.push({ ...spec, nth: index });
      }
    } catch {}
  }
  found.sort((a, b) => points(a) - points(b));
  ambiguous.sort((a, b) => points(a) - points(b));
  // A readable "2nd Use button" beats a brittle CSS path.
  const css = found.filter((l) => l.css);
  const good = found.filter((l) => !l.css);
  return [...good, ...ambiguous, ...css];
}

/**
 * Runs in the page: lists what a person could act on or read right now. Needs installDescribe().
 * Leaves the actionable elements in window.__jsMap so their locators can be verified from outside.
 */
export function collectMap({ testIdAttribute, maxAct, maxSee, hide }) {
  const INTERACTIVE =
    'button,a[href],input:not([type="hidden"]),select,textarea,summary,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="checkbox"],[role="switch"],[role="radio"],[role="option"],[role="combobox"],[role="treeitem"],[contenteditable=""],[contenteditable="true"]';
  const vw = innerWidth;
  const vh = innerHeight;
  const clamp = (v, max) => Math.min(max - 1, Math.max(0, v));
  /** On screen, and not underneath something else (a dialog's backdrop, a toast). */
  const showing = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.bottom <= 0 || r.right <= 0 || r.top >= vh || r.left >= vw) return false;
    const s = getComputedStyle(el);
    if (s.visibility !== "visible" || s.opacity === "0") return false;
    const top = document.elementFromPoint(clamp(r.left + r.width / 2, vw), clamp(r.top + r.height / 2, vh));
    return !!top && (top === el || el.contains(top) || (top.contains(el) && top.closest(INTERACTIVE) === el.closest(INTERACTIVE)));
  };
  const act = [];
  const taken = new Set();
  const add = (el) => {
    // What the config keeps out of pictures (dev tools, overlays) is not part of the page either.
    if (taken.has(el) || act.length >= maxAct || (hide && el.closest(hide)) || !showing(el)) return;
    taken.add(el);
    act.push(el);
  };
  for (const el of document.querySelectorAll(INTERACTIVE)) add(el);
  // Things that are clickable only because of a handler: the outermost element showing the hand cursor.
  const all = document.body.getElementsByTagName("*");
  for (let i = 0; i < all.length && i < 6000; i++) {
    const el = all[i];
    if (el.closest(INTERACTIVE) || getComputedStyle(el).cursor !== "pointer") continue;
    if (el.parentElement && el.parentElement !== document.body && getComputedStyle(el.parentElement).cursor === "pointer") continue;
    add(el);
  }
  window.__jsMap = act;
  // What is open on top of the page: a dialog, a sheet, a menu. A picture taken now shows that state, not the page beneath it.
  const onScreen = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width >= 4 && r.height >= 4 && r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw && s.visibility === "visible" && s.display !== "none" && s.opacity !== "0";
  };
  const floats = (el) => {
    for (let n = el; n && n !== document.body; n = n.parentElement) if (/^(fixed|absolute)$/.test(getComputedStyle(n).position)) return true;
    return false;
  };
  const MODAL = 'dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]';
  const open = [...document.querySelectorAll(MODAL + ',[role="menu"],[role="listbox"]')].filter((el) => onScreen(el) && (el.matches(MODAL) || floats(el)));
  const top = open.filter((l) => !open.some((o) => o !== l && o.contains(l))).pop() ?? null;
  const say = (el) => (el?.innerText ?? el?.textContent ?? "").replace(/\s+/g, " ").trim();
  const layerName = (el) => {
    const by = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => document.getElementById(id)).map((n) => n?.getAttribute("aria-label") || say(n)).filter(Boolean).join(" ");
    const opener = el.id ? document.querySelector(`[aria-controls="${CSS.escape(el.id)}"]`) : null;
    return (el.getAttribute("aria-label") || by || say(el.querySelector('h1,h2,h3,[role="heading"]')) || opener?.getAttribute("aria-label") || say(opener) || "").slice(0, 80);
  };
  const layer = top ? { role: top.matches(MODAL) ? "dialog" : top.getAttribute("role"), name: layerName(top) } : null;
  const see = [];
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n && see.length < maxSee; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || seen.has(el) || !n.nodeValue.trim() || el.closest("script,style,noscript,#__next-route-announcer__")) continue;
    seen.add(el);
    const raw = (el.innerText ?? "").trim();
    const text = raw.replace(/\s+/g, " ");
    if (text.length < 2 || text.length > 160 || /\n/.test(raw) || !showing(el)) continue;
    // Around the words themselves, as a check on them is marked: a paragraph is as wide as its column whatever it says.
    const own = el.getBoundingClientRect();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const range = document.createRange();
    range.selectNodeContents(el);
    for (const q of range.getClientRects()) {
      if (q.width < 1 || q.height < 1 || q.width >= own.width - 0.5 && q.height >= own.height - 0.5 && el.childElementCount) continue;
      (x0 = Math.min(x0, q.left)), (y0 = Math.min(y0, q.top)), (x1 = Math.max(x1, q.right)), (y1 = Math.max(y1, q.bottom));
    }
    (x0 = Math.max(x0, own.left)), (y0 = Math.max(y0, own.top)), (x1 = Math.min(x1, own.right)), (y1 = Math.min(y1, own.bottom));
    const r = x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : own;
    // Words the page announces as they appear (a toast, a status line): what a step said back, for the atlas.
    const live = !!el.closest('[aria-live]:not([aria-live="off"]),[role="status"],[role="alert"]');
    see.push({ text, box: { x: r.x / vw, y: r.y / vh, w: r.width / vw, h: r.height / vh }, ...(live ? { live: true } : {}) });
  }
  return { act: act.map((el) => ({ ...window.__jsDescribe(el, testIdAttribute), inLayer: !!top && top.contains(el), popup: el.getAttribute("aria-haspopup"), href: (() => { const a = el.closest("a[href]"); try { const u = a && new URL(a.href); return u && u.origin === location.origin ? u.pathname + u.search : null; } catch { return null; } })() })), see, layer };
}

/**
 * A map of the page as it is now: every control with a verified way to find it again, and every phrase a
 * person can read. Stored next to a capture so the still picture can be pointed at like the live page.
 * Text that came from the journey's named values is written as {{name}}; anything holding a secret is left out.
 */
export async function mapPage(page, config = {}, vars = {}, { data = [] } = {}) {
  // Named after the starting data ("Strawberries"), so it is an example of what the page holds, not part of the page.
  const fromData = (text) => !!text && data.some((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "iu").test(text));
  // A key of the scenario stands for its words on a page only when they are free words ("Maple house"), never a count or a choice.
  const named = Object.entries(vars).filter(([, v]) => typeof v?.value === "string" && v.value.length >= 3 && (!v.scenario || v.words)).sort((a, b) => b[1].value.length - a[1].value.length);
  const withVars = (text) => {
    if (!text) return text;
    let out = text;
    for (const [name, v] of named) {
      if (!out.includes(v.value)) continue;
      if (v.secret) return null;
      out = out.split(v.value).join(`{{${name}}}`);
    }
    return out;
  };
  await page.evaluate(installDescribe);
  const raw = await page.evaluate(collectMap, { testIdAttribute: config.testIdAttribute, maxAct: 160, maxSee: 260, hide: (config.screenshots?.hide ?? []).join(",") || null });
  const act = await Promise.all(raw.act.map(async (d, i) => {
    const unique = [];
    const ambiguous = [];
    await Promise.all(candidates(d).slice(0, 6).map(async (spec) => {
      try {
        const hits = await toLocator(page, spec, config).evaluateAll((els) => els.map((e) => window.__jsMap.indexOf(e)));
        if (hits.length === 1 && hits[0] === i) unique.push(spec);
        else if (hits.length > 1 && hits.length <= 50 && hits.includes(i) && !spec.css && !spec.within) ambiguous.push({ ...spec, nth: hits.indexOf(i) });
      } catch {}
    }));
    unique.sort((a, b) => points(a) - points(b));
    ambiguous.sort((a, b) => points(a) - points(b));
    const locators = [...unique.filter((l) => !l.css), ...ambiguous, ...unique.filter((l) => l.css)].slice(0, 3);
    if (!locators.length) return null;
    const vp = d.viewport;
    // As the page says it. The map keeps it with {{name}} where a named value stood, and in that form the data's own
    // words are no longer in it to be recognised.
    const said = d.name || d.label || d.placeholder || d.text || d.title || d.testId || d.tag;
    const name = withVars(said);
    if (name === null) return null;
    const value = d.editable && !d.secret && d.value ? withVars(d.value) : null;
    return {
      box: { x: d.box.x / vp.width, y: d.box.y / vp.height, w: d.box.width / vp.width, h: d.box.height / vp.height },
      name: name.slice(0, 120),
      role: d.role,
      text: withVars(d.text) || "",
      editable: d.editable,
      secret: d.secret,
      value,
      options: d.select ? d.select.filter((o) => !o.disabled).map((o) => o.label) : null,
      checked: d.checked,
      disabled: d.disabled,
      locators,
      ...(d.inLayer ? { inLayer: true } : {}),
      ...(d.popup && d.popup !== "false" ? { popup: d.popup } : {}),
      // Called nothing at all: no label, no words in it, no id. It can only be found by where it sits in the markup.
      ...(d.name || d.label || d.placeholder || d.text || d.title || d.altText || d.testId || !d.blank ? {} : { unnamed: true }),
      // Where a link leads, so a page that needs a real id in its address can be reached the way a person reaches it.
      ...(d.href && withVars(d.href) === d.href ? { href: d.href.slice(0, 300) } : {}),
      // Named after the starting data, or only findable inside something that is ("Use" in the Strawberries card).
      ...(fromData(said) || fromData(locators[0].within?.name) ? { data: true } : {}),
    };
  }));
  const see = raw.see.map((s) => ({ ...s, text: withVars(s.text) })).filter((s) => s.text);
  const layer = raw.layer ? { role: raw.layer.role, name: withVars(raw.layer.name) || "" } : null;
  return { v: 2, act: act.filter(Boolean), see, layer };
}
