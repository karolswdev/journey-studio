// The journey file format. One journey = one JSON file: where it starts, then ordered steps with their checks.

export const ACTIONS = ["click", "fill", "press", "select", "check", "uncheck", "hover", "goto", "expect"];
// "absent" is the other side of "text" (these words are not on the page); "enabled" and "disabled" say whether a
// control that is showing can be used.
export const CHECKS = ["text", "absent", "visible", "hidden", "enabled", "disabled", "url", "value"];
const LOCATOR_KEYS = ["testId", "role", "label", "placeholder", "text", "altText", "title", "css"];

/** A stable id for a step written by hand without one: the same file always yields the same ids. */
function derivedId(seed) {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}
const idOf = (input, seed) => (/^[a-z0-9]{4,16}$/.test(input.id ?? "") ? input.id : derivedId(seed + JSON.stringify(input)));

export class JourneyError extends Error {
  constructor(message, where) {
    super(where ? `${where}: ${message}` : message);
    this.where = where;
  }
}

// Browser-safe on purpose: the Studio UI imports this module too.
export const newId = () =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("");

const str = (v, max = 2000) => (typeof v === "string" ? v.slice(0, max) : "");

/** A target is either a way to find an element, or the name of one declared on a page ("login.email"). */
const REF = /^[a-z0-9][a-z0-9-]*\.[A-Za-z][A-Za-z0-9]*$/;
const hasLocator = (t) => !!t && typeof t === "object" && ((typeof t.ref === "string" && t.ref !== "") || LOCATOR_KEYS.some((k) => typeof t[k] === "string" && t[k] !== ""));

export function normalizeLocator(input, where = "target") {
  if (!input || typeof input !== "object") throw new JourneyError("Choose an element.", where);
  // A named element is saved as its name alone; its page definition says how to find it.
  if (typeof input.ref === "string" && input.ref !== "") {
    if (!REF.test(input.ref)) throw new JourneyError(`"${input.ref}" is not a page element name. Write it as page.element, like login.email.`, where);
    return { ref: input.ref };
  }
  const key = LOCATOR_KEYS.find((k) => typeof input[k] === "string" && input[k] !== "");
  if (!key) throw new JourneyError("Choose an element.", where);
  const out = { [key]: str(input[key], 500) };
  if (key === "role" && typeof input.name === "string") out.name = str(input.name, 300);
  // The name may be followed by a count that changes with the data: "Dashboard" also finds "Dashboard 2".
  if (out.name && input.counted === true) out.counted = true;
  if (input.exact === false) out.exact = false;
  if (Number.isInteger(input.nth) && input.nth >= 0) out.nth = input.nth;
  if (input.within) out.within = normalizeLocator(input.within, where + ".within");
  return out;
}

function normalizeCheck(input, where) {
  if (!input || !CHECKS.includes(input.type)) throw new JourneyError("Unknown check.", where);
  const out = { id: idOf(input, where), type: input.type };
  if (input.type === "text" || input.type === "absent") {
    if (!str(input.text).trim()) throw new JourneyError(input.type === "text" ? "Say which text should be visible." : "Say which text should not be there.", where);
    out.text = str(input.text, 500);
    if (input.exact === false) out.exact = false;
  } else if (input.type === "url") {
    if (!str(input.url).trim()) throw new JourneyError("Say which address the page should be on.", where);
    out.url = str(input.url, 500);
  } else {
    if (hasLocator(input.target)) out.target = normalizeLocator(input.target, where);
    if (input.type === "value") out.value = str(input.value);
  }
  if (input.label) out.label = str(input.label, 200);
  return out;
}

function normalizeStep(input, where) {
  if (!input || !ACTIONS.includes(input.action)) throw new JourneyError("Unknown action.", where);
  const a = input.action;
  const out = { id: idOf(input, where), action: a };
  if (input.label) out.label = str(input.label, 200);
  if (a === "goto") {
    if (!str(input.url).trim()) throw new JourneyError("Enter an address.", where);
    out.url = str(input.url, 1000);
  } else if (a === "press") {
    if (!str(input.key).trim()) throw new JourneyError("Choose a key.", where);
    out.key = str(input.key, 40);
    if (input.target) out.target = normalizeLocator(input.target, where);
  } else if (a !== "expect") {
    // A step added by hand may not have its control chosen yet; it is saved as a draft and fails clearly if run.
    if (hasLocator(input.target)) out.target = normalizeLocator(input.target, where);
    if (a === "fill" || a === "select") out.value = str(input.value);
  }
  const expect = Array.isArray(input.expect) ? input.expect : [];
  if (expect.length > 32) throw new JourneyError("A step can have up to 32 checks.", where);
  if (expect.length) out.expect = expect.map((c, i) => normalizeCheck(c, `${where}, check ${i + 1}`));
  if (input.note) out.note = str(input.note, 2000);
  if (input.skip === true) out.skip = true;
  if (Number.isFinite(input.timeout) && input.timeout > 0) out.timeout = Math.min(120000, Math.round(input.timeout));
  return out;
}

/** Validates and returns a journey with a stable key order, so files diff cleanly. */
export function normalizeJourney(input) {
  if (!input || typeof input !== "object") throw new JourneyError("A journey must be a JSON object.");
  const name = str(input.name, 160).trim();
  if (!name) throw new JourneyError("Give the journey a name.");
  const out = { name };
  if (input.description) out.description = str(input.description, 4000);
  // The document that describes this journey, when the project wrote one first.
  if (input.brief) out.brief = str(input.brief, 120);
  if (Array.isArray(input.tags) && input.tags.length)
    out.tags = [...new Set(input.tags.map((t) => str(t, 40).trim()).filter(Boolean))].slice(0, 12);
  if (input.viewport) out.viewport = str(input.viewport, 40);
  if (input.setup?.use) {
    out.setup = { use: str(input.setup.use, 60) };
    if (input.setup.preset) out.setup.preset = str(input.setup.preset, 60);
    if (input.setup.values && typeof input.setup.values === "object" && Object.keys(input.setup.values).length)
      out.setup.values = input.setup.values;
  }
  out.start = str(input.start, 1000).trim() || "/";
  const steps = Array.isArray(input.steps) ? input.steps : [];
  if (steps.length > 200) throw new JourneyError("A journey can have up to 200 steps.");
  out.steps = steps.map((s, i) => normalizeStep(s, `Step ${i + 1}`));
  const seen = new Set();
  for (const s of out.steps) {
    if (seen.has(s.id)) s.id = newId();
    seen.add(s.id);
  }
  return out;
}

/** One-line JSON with breathing room: { "role": "button", "name": "Sign In" } */
function inline(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(inline).join(", ")}]`;
  const keys = Object.keys(v);
  return keys.length ? `{ ${keys.map((k) => `${JSON.stringify(k)}: ${inline(v[k])}`).join(", ")} }` : "{}";
}
const depth = (v) => (v === null || typeof v !== "object" ? 0 : 1 + Math.max(0, ...Object.values(v).map(depth)));

/** JSON that reads well in a diff: small objects (a locator, a check, a short step) stay on one line. */
export function pretty(value, indent = "") {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (indent !== "" && depth(value) <= 2) {
    const flat = inline(value);
    if (flat.length + indent.length <= 110) return flat;
  }
  const inner = indent + "  ";
  if (Array.isArray(value)) return value.length ? `[\n${value.map((v) => inner + pretty(v, inner)).join(",\n")}\n${indent}]` : "[]";
  const keys = Object.keys(value);
  return keys.length ? `{\n${keys.map((k) => `${inner}${JSON.stringify(k)}: ${pretty(value[k], inner)}`).join(",\n")}\n${indent}}` : "{}";
}

export const serialize = (journey) => pretty(normalizeJourney(journey)) + "\n";

export function countChecks(journey) {
  return journey.steps.reduce((n, s) => n + (s.expect?.length ?? 0), 0);
}

/** "Sign In" button, "Email" field — a short human name for a locator. */
export function describeLocator(l) {
  if (!l) return "";
  const base = l.role
    ? l.name
      ? `“${l.name}” ${l.role}`
      : l.role
    : l.label
      ? `“${l.label}” field`
      : l.placeholder
        ? `“${l.placeholder}” field`
        : l.text
          ? `“${l.text}”`
          : l.altText
            ? `“${l.altText}” image`
            : l.title
              ? `“${l.title}”`
              : l.testId
                ? l.testId
                : l.css;
  return base + (l.nth !== undefined ? ` #${l.nth + 1}` : "") + (l.within ? ` in ${describeLocator(l.within)}` : "");
}

/** The short name used when a step has no label of its own. */
export function locatorName(l) {
  if (!l) return "";
  // An id is written for code ("age-attestation-field"); a person reads it as words.
  const words = (id) => String(id).replace(/[-_.]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().replace(/^\p{Ll}/u, (ch) => ch.toUpperCase());
  return l.name || l.label || l.placeholder || l.text || l.altText || l.title || (l.testId ? words(l.testId) : "") || l.css || l.ref || "";
}

/** `labels` maps named values to how people call them: { "user.email": "Shopper's email" }. */
export function describeStep(step, labels = {}) {
  if (step.label) return step.label;
  const t = locatorName(step.target) || "…";
  const named = (v) => {
    const m = /^\{\{\s*([\w.-]+)\s*\}\}$/.exec(v ?? "");
    return m ? (labels[m[1]] ?? m[1]) : `“${v ?? ""}”`;
  };
  switch (step.action) {
    case "click":
      return `Click ${t}`;
    case "fill":
      return `Type ${named(step.value)} into ${t}`;
    case "press":
      return `Press ${step.key}` + (step.target ? ` in ${t}` : "");
    case "select":
      return `Choose ${named(step.value)} in ${t}`;
    case "check":
      return `Tick ${t}`;
    case "uncheck":
      return `Untick ${t}`;
    case "hover":
      return `Hover over ${t}`;
    case "goto":
      return `Go to ${step.url}`;
    default:
      return "Check the page";
  }
}

export function describeCheck(c) {
  if (c.label) return c.label;
  switch (c.type) {
    case "text":
      return `See “${c.text}”`;
    case "url":
      return `Address is ${c.url}`;
    case "visible":
      return `${locatorName(c.target)} is visible`;
    case "hidden":
      return `${locatorName(c.target)} is gone`;
    case "absent":
      return `No “${c.text}”`;
    case "enabled":
      return `${locatorName(c.target)} is enabled`;
    case "disabled":
      return `${locatorName(c.target)} is disabled`;
    default:
      return `${locatorName(c.target)} has value “${c.value}”`;
  }
}
