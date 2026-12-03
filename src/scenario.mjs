// A scenario is a tree of keys: what is true before a journey's first step.
//
// Every value in it has an address, the path of keys that leads to it: `household`, `people.0.name`,
// `billing.prefill.country`. A key holds a value, or points at another key by writing its address in braces:
//
//   { "country": "PL", "billing": { "prefill": { "country": "{{country}}" } } }
//
// so one fact is said once and everything that depends on it follows. The whole tree, with every pointer followed, is
// what a project's setup is given to make the data from; and every key can be used in a journey's steps and checks the
// same way (`{{billing.prefill.country}}`), so the scenario steers what is seeded, what is typed and what is expected.
//
// This file is plain functions with no Node imports: the Studio's interface uses it too.

const REF = /\{\{\s*([\w.-]+)\s*\}\}/g;
const WHOLE = /^\s*\{\{\s*([\w.-]+)\s*\}\}\s*$/;
const plain = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const SECRET_KEY = /pass(word)?|secret|token|api.?key|credential/i;

/** The key a value points at when it is nothing but a pointer ("{{country}}"), or null. */
export const pointsAt = (value) => (typeof value === "string" ? WHOLE.exec(value)?.[1] ?? null : null);
/** Every key a value mentions. */
export const mentions = (value) => (typeof value === "string" ? [...value.matchAll(REF)].map((m) => m[1]) : []);

/** The value at a key, or undefined. */
export const at = (values, key) => String(key).split(".").reduce((v, k) => (v !== null && typeof v === "object" ? v[k] : undefined), values);

/** The tree with one key set, making the keys on the way. Nothing given is changed. */
export function put(values, key, value) {
  const [head, ...rest] = String(key).split(".");
  const here = Array.isArray(values) ? [...values] : { ...(plain(values) ? values : {}) };
  here[head] = rest.length ? put(here[head], rest.join("."), value) : value;
  return here;
}

/** The tree without one key. Keys left holding nothing on the way go too. */
export function drop(values, key) {
  const [head, ...rest] = String(key).split(".");
  if (values === null || typeof values !== "object") return values;
  if (Array.isArray(values)) return rest.length ? values.map((v, i) => (String(i) === head ? drop(v, rest.join(".")) : v)) : values.filter((_, i) => String(i) !== head);
  const here = { ...values };
  if (!rest.length) delete here[head];
  else {
    here[head] = drop(here[head], rest.join("."));
    if (plain(here[head]) && !Object.keys(here[head]).length) delete here[head];
  }
  return here;
}

/** What a setup's fields hold when nothing is said: their defaults, groups included. */
export function defaultsOf(fields = []) {
  const out = {};
  for (const f of fields ?? []) {
    if (f.type === "group") {
      const inner = defaultsOf(f.fields);
      if (Object.keys(inner).length) out[f.key] = inner;
    } else if (f.default !== undefined) out[f.key] = structuredClone(f.default);
  }
  return out;
}

/** One tree laid over another: keys are merged all the way down; a list or a single value replaces what was there. */
export function merge(base, over) {
  if (!plain(base) || !plain(over)) return over === undefined ? base : structuredClone(over);
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = merge(base[k], v);
  return out;
}

/** Every single value in the tree with its key, in the order written. */
export function leaves(values, prefix = "") {
  const out = [];
  if (values === null || typeof values !== "object") return prefix ? [[prefix, values]] : out;
  for (const [k, v] of Array.isArray(values) ? values.map((x, i) => [i, x]) : Object.entries(values)) {
    const key = prefix ? `${prefix}.${k}` : String(k);
    if (v !== null && typeof v === "object") out.push(...leaves(v, key));
    else out.push([key, v]);
  }
  return out;
}

/**
 * The tree with every pointer followed. A value that is only a pointer becomes what it points at, whatever that is (a
 * number stays a number, a list a list); a pointer inside other words is written out in their place.
 *
 * `later` names keys that only exist once the data has been made (an account's email): pointers at those are left as
 * written. Returns the followed tree, which key points where (`links`), and what could not be followed, in words.
 */
export function resolve(values, { later = () => false } = {}) {
  const links = {};
  const problems = [];
  const done = new Map();
  const follow = (key, trail) => {
    if (done.has(key)) return done.get(key);
    const raw = at(values, key);
    if (trail.includes(key)) {
      problems.push(`“${trail[0]}” leads back to itself (${[...trail, key].join(" → ")}).`);
      return raw;
    }
    const out = settle(raw, key, [...trail, key]);
    done.set(key, out);
    return out;
  };
  const target = (name, from, trail) => {
    if (later(name)) return { later: true };
    if (at(values, name) === undefined) {
      problems.push(`“${from}” points at “${name}”, which is not a key here.`);
      return { missing: true };
    }
    return { value: follow(name, trail) };
  };
  const settle = (v, key, trail) => {
    if (Array.isArray(v)) return v.map((x, i) => settle(x, `${key}.${i}`, trail));
    if (plain(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, settle(x, key ? `${key}.${k}` : k, trail)]));
    if (typeof v !== "string" || !v.includes("{{")) return v;
    const whole = pointsAt(v);
    if (whole) {
      links[key] = whole;
      const t = target(whole, key, trail);
      return t.later || t.missing ? v : structuredClone(t.value);
    }
    return v.replace(REF, (text, name) => {
      const t = target(name, key, trail);
      return t.later || t.missing ? text : t.value === null || typeof t.value === "object" ? "" : String(t.value);
    });
  };
  const out = {};
  for (const k of Object.keys(plain(values) ? values : {})) out[k] = follow(k, []);
  return { values: out, links, problems: [...new Set(problems)] };
}

/**
 * The keys of a scenario as a person meets them: each single value with its key, what it is called (from the setup's
 * fields: "Robin · Role"), what it is, whether the setup declared it, and whether it reads like a secret.
 * `values` are as written, so a pointer shows as `to`; `resolved` (optional) supplies what each key comes to.
 */
export function keysOf(fields = [], values = {}, resolved = values) {
  const labels = new Map();
  const kinds = new Map();
  const walk = (fs, vs, prefix, said) => {
    for (const f of fs ?? []) {
      const key = prefix ? `${prefix}.${f.key}` : f.key;
      const label = said ? `${said} · ${f.label ?? f.key}` : f.label ?? f.key;
      const v = vs?.[f.key];
      if (f.type === "group") walk(f.fields, plain(v) ? v : {}, key, label);
      else if (f.type === "list") {
        const lead = (f.fields ?? []).find((x) => x.type === "text")?.key;
        (Array.isArray(v) ? v : []).forEach((row, i) => walk(f.fields, row, `${key}.${i}`, (lead && typeof row?.[lead] === "string" && !row[lead].includes("{{") && row[lead]) || `${f.itemLabel ?? f.label} ${i + 1}`));
      } else (labels.set(key, label), kinds.set(key, f.type));
    }
  };
  walk(fields, values, "", "");
  return leaves(values).map(([key, raw]) => {
    const value = at(resolved, key);
    const kind = kinds.get(key) ?? (typeof value === "number" ? "number" : typeof value === "boolean" ? "boolean" : "text");
    return { key, label: labels.get(key) ?? key, value, raw, to: pointsAt(raw), kind, declared: labels.has(key), secret: SECRET_KEY.test(key.split(".").at(-1)) };
  });
}

/** The keys of a tree that the setup's fields do not declare: what a scenario carries beyond the form. */
export function freeOf(fields = [], values = {}) {
  const declared = new Set((fields ?? []).map((f) => f.key));
  return Object.fromEntries(Object.entries(plain(values) ? values : {}).filter(([k]) => !declared.has(k)));
}

// ---- parts of a scenario that mean the same thing in every app ----

/**
 * "What the assistant answers": the field for an app whose screens talk to a language model. A scenario lists what the
 * model answers to what, so a conversation is the same on every run and can reach exactly the answer a screen has to
 * handle: plain words, or a tool call with its arguments (the structured answer an app turns into cards and buttons).
 *
 *   "assistant": [{ "when": "bought oat milk", "says": "Adding it.", "tool": "add_items", "with": "{\"items\":[…]}" },
 *                 { "when": "/expir/", "says": "{{items.0.name}} are the first to go." }]
 *
 * `when` is words found anywhere in what was said (case and spacing aside), or a /pattern/; left empty it answers
 * anything. The first that fits wins. `with` is the tool's arguments as JSON. The app's journey endpoint hands the list
 * to whatever stands in for its model under test (docs/APP-CONTRACT.md, "What the assistant answers").
 * `tools` are the tools the app's model can call, offered by name: `["add_items", { value: "add_items", label: "Adds food" }]`.
 */
export function assistantAnswers({ key = "assistant", label = "The assistant answers", tools = [], max = 20 } = {}) {
  return {
    key,
    label,
    kind: "assistant",
    type: "list",
    itemLabel: "answer",
    max,
    default: [],
    help: "What the model answers to what, so a conversation is the same every run. Leave “When they say” empty to answer anything.",
    fields: [
      { key: "when", label: "When they say", type: "text", placeholder: "words, or /a pattern/" },
      { key: "says", label: "It says", type: "text" },
      ...(tools.length ? [{ key: "tool", label: "And does", type: "select", default: "", options: [{ value: "", label: "Nothing" }, ...tools.map((t) => (typeof t === "string" ? { value: t, label: t } : t))] }, { key: "with", label: "With", type: "text", placeholder: '{"items":[{"name":"Milk"}]}' }] : []),
    ],
  };
}

/**
 * The people of a scenario: accounts, each with a name and a role. Nearly every product begins here. `roles` are the
 * roles the product has, the first being who a new person is by default.
 */
export function people({ key = "people", label = "People", roles = ["member"], max = 8, first = { name: "Alex" } } = {}) {
  const options = roles.map((r) => (typeof r === "string" ? { value: r, label: r.charAt(0).toUpperCase() + r.slice(1) } : r));
  return {
    key,
    label,
    kind: "people",
    type: "list",
    itemLabel: "person",
    max,
    default: first ? [{ role: options[0].value, ...first }] : [],
    fields: [
      { key: "name", label: "Name", type: "text" },
      { key: "role", label: "Role", type: "select", default: options[0].value, options },
    ],
  };
}

/**
 * The session a journey begins in: which of the people is using the app, and whether they are already signed in.
 * Two fields, to be spread into a setup's fields after `people()`: `...session()`.
 */
export function session({ of = "people", actor = "actAs", signedIn = "signedIn", first = "Alex" } = {}) {
  return [
    { key: actor, label: "Using the app", kind: "session", type: "select", optionsFrom: `${of}.name`, default: first, help: "This person's account is the one the journey uses." },
    { key: signedIn, label: "Starts signed in", kind: "session", type: "boolean", default: true, help: "Turn off to begin at the sign-in form." },
  ];
}

/** What is already waiting for someone when the journey begins: notifications, each for one of the people. */
export function notifications({ key = "notifications", label = "Waiting for them", of = "people", max = 20 } = {}) {
  return {
    key,
    label,
    kind: "notifications",
    type: "list",
    itemLabel: "notification",
    max,
    default: [],
    fields: [
      { key: "title", label: "Title", type: "text" },
      { key: "message", label: "Says", type: "text" },
      { key: "for", label: "For", type: "select", optionsFrom: `${of}.name` },
      { key: "read", label: "Read", type: "boolean", default: false },
    ],
  };
}
