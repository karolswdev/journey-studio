// Starting data: what exists before a journey's first step.
//
// A starting point is a small world (some people, some food, a few facts), so it is drawn as one: each list is a
// table of its things, each fact a line. How the data is made is the project's own code; this screen shows that
// code's stages as they run, and, for whoever wants to look deeper, exactly what came out of them: the accounts,
// their credentials, the ids. Data can be held alive so a person can sign in to the app and look around.
import { ArrowRight, Bell, Bot, Boxes, CalendarClock, Check, CreditCard, Flag, Hash, KeyRound, ListChecks, Mail, MousePointer2, Settings2, Tag, UsersRound, ChevronRight, Copy, CornerDownRight, Eye, FileJson, Link2, MoreHorizontal, Play, Plus, Timer, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCan, useProject } from "./App";
import { api, type Look, type StartPart, type StartPoint, type StartSetup, type TryResult } from "./lib/api";
import { socket } from "./lib/socket";
import type { Field } from "./lib/types";
import { cx, journeyPath, navigate, plural, setQuery, useData, useLens, useLocation } from "./lib/util";
import { at, defaultsOf, drop, freeOf, keysOf, merge, pointsAt, put, resolve, type ScenarioKey } from "../../src/scenario.mjs";
import { Button, Empty, MenuButton, Popover, Switch, useToast } from "./ui";

type Draft = { name: string; description: string; values: Record<string, unknown> };
type Row = Record<string, unknown>;
type PathTo = (string | number)[];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const defaults = (s: StartSetup) => defaultsOf(s.fields);
/** What someone typed as a free key's value, as the thing it reads like: a number, yes or no, or words. */
const typed = (text: string): unknown => (/^-?\d+(\.\d+)?$/.test(text.trim()) ? Number(text) : text.trim() === "true" ? true : text.trim() === "false" ? false : text);
const shown = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "object" ? "…" : String(v));
const isSecret = (v: unknown): v is { $secret: true } => !!v && typeof v === "object" && (v as { $secret?: boolean }).$secret === true;
const seconds = (ms: number) => (ms < 950 ? `${Math.max(1, Math.round(ms / 10) * 10)} ms` : `${(ms / 1000).toFixed(1)} s`);
const PART: Record<StartPart, string> = { ready: "Ready", seed: "Make", enter: "Enter", release: "Remove", prepare: "Prepare" };

function optionsOf(field: Extract<Field, { type: "select" }>, all: Record<string, unknown>) {
  if (field.optionsFrom) {
    const [list, key] = field.optionsFrom.split(".");
    const rows = Array.isArray(all[list]) ? (all[list] as Row[]) : [];
    return rows.map((r) => String(r[key] ?? "")).filter(Boolean).map((v) => ({ value: v, label: v }));
  }
  return (field.options ?? []).map((o) => (typeof o === "string" ? { value: o, label: o } : o));
}

/** One value, edited in place: it looks like the value until it is touched. */
function Cell({ field, value, all, disabled, onChange, lead }: { field: Field; value: unknown; all: Record<string, unknown>; disabled?: boolean; onChange: (v: unknown) => void; lead?: boolean }) {
  if (field.type === "boolean") return <Switch label={field.label} checked={!!value} onChange={(x) => !disabled && onChange(x)} />;
  if (field.type === "select") {
    const opts = optionsOf(field, all);
    const known = opts.some((o) => o.value === value);
    return (
      <select className="w-in" aria-label={field.label} disabled={disabled} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)}>
        {!known && <option value={String(value ?? "")}>{String(value ?? "") || "—"}</option>}
        {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  }
  if (field.type === "number")
    return <input className="w-in is-num" type="number" aria-label={field.label} min={field.min} max={field.max} disabled={disabled} placeholder={field.nullable ? "—" : ""} value={value === null || value === undefined ? "" : String(value)} onChange={(e) => onChange(e.target.value === "" ? (field.nullable ? null : 0) : Number(e.target.value))} />;
  if (field.type === "list" || field.type === "group") return null;
  return <input className={cx("w-in", lead && "is-lead")} aria-label={field.label} disabled={disabled} placeholder={field.placeholder ?? field.label} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
}

/** A hidden value shows as dots until asked for; it is fetched for this person alone and forgotten again shortly. */
function Value({ value, look, at, canReveal }: { value: unknown; look: string; at: { name: string } | { path: PathTo }; canReveal: boolean }) {
  const toast = useToast();
  const [shown, setShown] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const secret = isSecret(value);
  const text = secret ? shown : value === null || value === undefined ? "" : String(value);
  const reveal = async () => {
    try {
      const v = (await api.reveal(look, at)).value;
      setShown(v);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setShown(null), 30_000);
      return v;
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
      return null;
    }
  };
  const copy = async () => {
    const v = secret ? shown ?? (canReveal ? await reveal() : null) : text;
    if (v !== null && v !== undefined) (await navigator.clipboard.writeText(v).then(() => toast("Copied", { tone: "success" }), () => {}));
  };
  return (
    <span className="mv">
      <code className={cx(secret && !shown && "is-hidden")}>{secret && !shown ? "••••••••••" : text}</code>
      {secret && !shown && canReveal && <button type="button" aria-label="Show" title="Show for 30 seconds" onClick={() => void reveal()}><Eye size={12} /></button>}
      {(!secret || canReveal) && <button type="button" aria-label="Copy" title="Copy" onClick={() => void copy()}><Copy size={12} /></button>}
    </span>
  );
}

/** What was made for one thing (a person's account), or for the whole starting point, as lines of name and value. */
function Made({ of, look, path, canReveal }: { of: unknown; look: string; path: PathTo; canReveal: boolean }) {
  if (!of || typeof of !== "object" || isSecret(of)) return null;
  return (
    <dl className="made">
      {Object.entries(of as Row).filter(([, v]) => v !== null && v !== undefined && !Array.isArray(v)).map(([k, v]) =>
        // A thing inside what was made (an account with its email and password) is shown under its name.
        typeof v === "object" && !isSecret(v) ? <div key={k} className="made-in"><dt>{k}</dt><dd><Made of={v} look={look} path={[...path, k]} canReveal={canReveal} /></dd></div> : (
          <div key={k}><dt>{k}</dt><dd>{typeof v === "boolean" ? <code>{v ? "yes" : "no"}</code> : <Value value={v} look={look} at={{ path: [...path, k] }} canReveal={canReveal} />}</dd></div>
        ),
      )}
    </dl>
  );
}

/** A list of things as a table: one line each, the first text field leading. */
function Things({ field, at: path, rows, all, disabled, onChange, look, deep, canReveal, tie }: { field: Extract<Field, { type: "list" }>; /** Its key in the scenario. */ at: string; rows: Row[]; all: Record<string, unknown>; disabled?: boolean; onChange: (rows: Row[]) => void; look: Look | null; deep: boolean; canReveal: boolean; tie: Tie }) {
  const cols = field.fields.filter((f) => f.type !== "list");
  const lead = cols.findIndex((f) => f.type === "text");
  const template = [...cols.map((f, i) => (i === lead ? "minmax(120px, 1.6fr)" : f.type === "number" ? "minmax(70px, .6fr)" : f.type === "boolean" ? "52px" : "minmax(84px, 1fr)")), "24px"].join(" ");
  const blank = Object.fromEntries(field.fields.map((x) => [x.key, x.default ?? (x.type === "number" ? null : x.type === "boolean" ? false : "")]));
  const made = look && Array.isArray((look.made as Row | null)?.[field.key]) ? ((look.made as Row)[field.key] as unknown[]) : null;
  return (
    <section className="things">
      <header><h3>{field.label}</h3><i>{rows.length}</i>{!disabled && (!field.max || rows.length < field.max) && <button type="button" className="things-add" onClick={() => onChange([...rows, blank])}><Plus size={12} />{field.itemLabel ?? "row"}</button>}</header>
      {rows.length > 0 && (
        <div className="things-grid" role="table" aria-label={field.label}>
          <div className="things-head" role="row" style={{ gridTemplateColumns: template }}>{cols.map((f) => <span key={f.key} role="columnheader">{f.label}</span>)}<span /></div>
          {rows.map((row, i) => (
            <div key={i} className="things-item" role="row">
              <div className="things-row" style={{ gridTemplateColumns: template }}>
                {cols.map((f, c) => <span key={f.key} role="cell"><Keyed k={`${path}.${i}.${f.key}`} raw={row[f.key]} tie={tie} disabled={disabled}><Cell field={f} value={row[f.key]} all={all} disabled={disabled} lead={c === lead} onChange={(v) => onChange(rows.map((r, j) => (j === i ? { ...r, [f.key]: v } : r)))} /></Keyed></span>)}
                {!disabled ? <button type="button" className="things-x" aria-label={`Remove this ${field.itemLabel ?? "row"}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}><X size={12} /></button> : <span />}
              </div>
              {deep && look && made?.[i] ? <Made of={made[i]} look={look.id} path={[field.key, i]} canReveal={canReveal} /> : null}
            </div>
          ))}
        </div>
      )}
      {field.help && <p className="things-help">{field.help}</p>}
    </section>
  );
}

/** What a value needs to be tied to another key: the keys there are, what each comes to, and how to write the tie. */
type Tie = { keys: ScenarioKey[]; resolved: Record<string, unknown>; set: (key: string, value: unknown) => void; showKeys: boolean };

/**
 * A value with its place in the scenario. It can be tied to another key instead of holding a value of its own: then it
 * shows where it points and what that comes to, and follows it from then on.
 */
function Keyed({ k, raw, tie, disabled, children }: { k: string; raw: unknown; tie: Tie; disabled?: boolean; children: React.ReactNode }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [find, setFind] = useState("");
  const to = pointsAt(raw);
  const target = to ? tie.keys.find((x) => x.key === to) : null;
  // Anything but itself and what is inside it; a key that already leads here would go round in a circle.
  const offered = tie.keys.filter((x) => x.key !== k && !x.key.startsWith(k + ".") && x.to !== k && (!find.trim() || `${x.key} ${x.label}`.toLowerCase().includes(find.trim().toLowerCase())));
  return (
    <span className={cx("keyed", to && "is-tied")} title={k}>
      {to ? (
        <span className="tied">
          <CornerDownRight size={12} />
          <b>{target?.label ?? to}</b>
          <i>{shown(at(tie.resolved, k))}</i>
          {!disabled && <button type="button" aria-label="Stop following" title="Keep the value, stop following" onClick={() => tie.set(k, at(tie.resolved, k) ?? "")}><X size={11} /></button>}
        </span>
      ) : children}
      {!to && !disabled && <button type="button" className="keyed-tie" aria-label={`Take ${k} from another key`} title="Take this from another key" onClick={(e) => (setFind(""), setAnchor(anchor ? null : e.currentTarget))}><Link2 size={12} /></button>}
      <Popover anchor={anchor} onClose={() => setAnchor(null)} align="end" className="keypick">
        <input autoFocus className="keypick-find" placeholder="Take it from…" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === "Enter" && offered[0] && (tie.set(k, `{{${offered[0].key}}}`), setAnchor(null))} />
        <div className="keypick-list">
          {offered.slice(0, 60).map((x) => (
            <button key={x.key} type="button" onClick={() => (tie.set(k, `{{${x.key}}}`), setAnchor(null))}>
              <b>{x.label}</b><i>{x.secret ? "••••" : shown(x.value)}</i>{x.label !== x.key && <code>{x.key}</code>}
            </button>
          ))}
        </div>
      </Popover>
    </span>
  );
}

/** The single values of a setup (or of a group inside it), each with its key; groups are drawn inside, under their name. */
function Facts({ fields, prefix, values, disabled, tie, look, deep, canReveal }: { fields: Field[]; prefix: string; values: Record<string, unknown>; disabled?: boolean; tie: Tie; look: Look | null; deep: boolean; canReveal: boolean }) {
  const key = (f: Field) => (prefix ? `${prefix}.${f.key}` : f.key);
  const here = (at(values, prefix) ?? {}) as Row;
  const own = prefix ? here : values;
  const single = fields.filter((f) => f.type !== "list" && f.type !== "group");
  return (
    <>
      {single.length > 0 && (
        <dl className="w-facts">
          {single.map((f) => (
            <div key={f.key} title={f.help}>
              <dt>{f.label}</dt>
              <dd><Keyed k={key(f)} raw={own[f.key]} tie={tie} disabled={disabled}><Cell field={f} value={own[f.key]} all={values} disabled={disabled} onChange={(v) => tie.set(key(f), v)} /></Keyed></dd>
            </div>
          ))}
        </dl>
      )}
      {fields.filter((f): f is Extract<Field, { type: "group" }> => f.type === "group").map((f) => (
        <section key={f.key} className="w-group">
          <h3>{f.label}{tie.showKeys && <code>{key(f)}</code>}</h3>
          <Facts fields={f.fields} prefix={key(f)} values={values} disabled={disabled} tie={tie} look={look} deep={deep} canReveal={canReveal} />
        </section>
      ))}
      {fields.filter((f): f is Extract<Field, { type: "list" }> => f.type === "list").map((f) => <Things key={f.key} field={f} at={key(f)} rows={Array.isArray(own[f.key]) ? (own[f.key] as Row[]) : []} all={values} disabled={disabled} onChange={(rows) => tie.set(key(f), rows)} look={prefix ? null : look} deep={deep} canReveal={canReveal} tie={tie} />)}
    </>
  );
}

// ---- the scene: a scenario drawn as the situation it is ----
//
// Nothing here knows a project. The shape comes from the setup's fields:
//   a list that something chooses from ("who is using the app": one of the people) is the cast, drawn as people;
//   a list whose things each name a member of the cast (a notification "for" someone) is drawn under that member;
//   any other list is tiles; single values are a strip of facts; a list of "when … it says …" is a conversation.

type ListField = Extract<Field, { type: "list" }>;
/** A pictogram for what a field is about: said by the field (`kind`), or read off its name. */
const KINDS: [RegExp, string, typeof Boxes][] = [
  [/people|users?|members?|accounts?|team|staff|customers?/i, "people", UsersRound],
  [/session|sign(ed)?.?in|log(ged)?.?in|actas|auth/i, "session", KeyRound],
  [/notif|alert|inbox|message/i, "notifications", Bell],
  [/invit/i, "invitations", Mail],
  [/assistant|\bai\b|model|chat/i, "assistant", Bot],
  [/billing|plan|payment|price|invoice|subscription|country|currency/i, "billing", CreditCard],
  [/flag|feature|experiment|consent|toggle/i, "flags", Flag],
  [/time|clock|date|days?|expir/i, "time", CalendarClock],
  [/servings?|amount|count|quantity|seats?/i, "number", Hash],
  [/task|todo|list|check/i, "list", ListChecks],
  [/setting|config|prefer/i, "settings", Settings2],
  [/name|title|label|household|shop|org|company/i, "name", Tag],
];
const iconOf = (f: Field) => (KINDS.find(([, kind]) => kind === f.kind) ?? KINDS.find(([words]) => words.test(`${f.key} ${f.label}`)))?.[2] ?? (f.type === "list" ? Boxes : Tag);
const Glyph = ({ of, size = 14 }: { of: Field; size?: number }) => {
  const Icon = iconOf(of);
  return <Icon size={size} className="sc-glyph" />;
};
const NAMES = ["Alex", "Sam", "Robin", "Jules", "Kai", "Noor", "Mina", "Theo", "Ines", "Otis"];
/** The ways to add one: for a list whose things are of a few kinds (a person's role, where food is kept), one way each. */
function ways(list: ListField, rows: Row[]): { label: string; row: Row }[] {
  const lead = list.fields.find((f) => f.type === "text");
  const by = list.fields.find((f): f is Extract<Field, { type: "select" }> => f.type === "select" && !f.optionsFrom && (f.options?.length ?? 0) > 1 && (f.options?.length ?? 0) <= 6);
  // A person is given a name nobody here has yet, so two of them are never mistaken for one.
  const named = list.kind === "people" || /people|users?|members?/i.test(list.key) ? NAMES.find((n) => !rows.some((r) => lead && r[lead.key] === n)) : undefined;
  const base = { ...blankOf(list), ...(lead && named ? { [lead.key]: named } : {}) };
  if (!by) return [{ label: list.itemLabel ?? "one", row: base }];
  return by.options!.map((o) => (typeof o === "string" ? { value: o, label: o } : o)).filter((o) => o.value !== "").map((o) => ({ label: o.label.replace(/\s*\(.*\)$/, ""), row: { ...base, [by.key]: o.value } }));
}
/** The add control of a list: one press for the plain case, or one per kind of thing. */
function Add({ list, rows, add }: { list: ListField; rows: Row[]; add: (row: Row) => void }) {
  if (list.max && rows.length >= list.max) return null;
  const options = ways(list, rows);
  return (
    <span className="sc-add">
      <Plus size={12} />
      {options.map((o) => <button key={o.label} type="button" onClick={() => add(o.row)}>{o.label}</button>)}
    </span>
  );
}
const hueOf = (word: string) => [...word].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
function blankOf(f: ListField): Row {
  return Object.fromEntries(f.fields.map((x) => [x.key, x.default ?? (x.type === "number" ? null : x.type === "boolean" ? false : "")]));
}
/** Takes a thing away the way it arrived: it draws in, then it is gone. */
const leave = (el: Element | null | undefined, then: () => void) => {
  const card = el?.closest<HTMLElement>(".sc-card, .sc-chip, .sc-turn");
  if (!card || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return then();
  card.animate([{ opacity: 1, scale: 1 }, { opacity: 0, scale: 0.86 }], { duration: 170, easing: "ease-in" }).finished.then(then, then);
};

/**
 * Words that may take part of themselves from other keys ("Welcome to {{household}}"). At rest they read as they will
 * come out; touched, they show what was written, so the key can be edited.
 */
function Words({ k, raw, tie, className, ...rest }: { k: string; raw: unknown; tie: Tie } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value">) {
  const [editing, setEditing] = useState(false);
  const written = String(raw ?? "");
  const follows = written.includes("{{");
  return <input {...rest} className={cx("w-in", className, follows && !editing && "is-following")} title={follows ? written : undefined} value={follows && !editing ? shown(at(tie.resolved, k)) : written} onFocus={() => setEditing(true)} onBlur={() => setEditing(false)} />;
}

/** One value of a thing, as the control its kind deserves: a switch you can read, a choice, an amount, a line of words. */
function Part({ field, k, row, all, tie, disabled, set }: { field: Field; k: string; row: Row; all: Record<string, unknown>; tie: Tie; disabled?: boolean; set: (v: unknown) => void }) {
  const v = row[field.key];
  if (field.type === "boolean") return <button type="button" role="switch" aria-checked={!!v} disabled={disabled} title={k} className={cx("sc-flag", !!v && "is-on")} onClick={() => set(!v)}>{v ? <Check size={11} strokeWidth={3} /> : <X size={11} />}{field.label}</button>;
  if (field.type === "select") {
    const opts = optionsOf(field, all);
    return (
      <label className="sc-pick" title={k}>
        <Glyph of={field} size={13} /><small>{field.label}</small>
        <select aria-label={field.label} disabled={disabled} value={String(v ?? "")} onChange={(e) => set(e.target.value)}>
          {!opts.some((o) => o.value === String(v ?? "")) && <option value={String(v ?? "")}>{String(v ?? "") || "—"}</option>}
          {opts.map((o) => <option key={o.value} value={o.value}>{o.label.replace(/\s*\(.*\)$/, "")}</option>)}
        </select>
      </label>
    );
  }
  if (field.type === "number") return <label className="sc-num" title={k}><Glyph of={field} size={13} /><small>{field.label}</small><input type="number" aria-label={field.label} min={field.min} max={field.max} disabled={disabled} placeholder="—" value={v === null || v === undefined ? "" : String(v)} onChange={(e) => set(e.target.value === "" ? (field.nullable ? null : 0) : Number(e.target.value))} /></label>;
  if (field.type !== "text") return null;
  return <label className="sc-line"><small>{field.label}</small><Keyed k={k} raw={v} tie={tie} disabled={disabled}><Words k={k} raw={v} tie={tie} aria-label={field.label} disabled={disabled} placeholder={field.placeholder ?? field.label} onChange={(e) => set(e.target.value)} /></Keyed></label>;
}

/** A thing as a card: its face, its name written on it, the rest of what it is underneath. */
function Card({ list, k, row, all, tie, disabled, onChange, onRemove, hide = [], small, star, children }: { list: ListField; k: string; row: Row; all: Record<string, unknown>; tie: Tie; disabled?: boolean; onChange: (row: Row) => void; onRemove: () => void; hide?: string[]; small?: boolean; star?: { on: boolean; label: string; choose: () => void } | null; children?: React.ReactNode }) {
  const lead = list.fields.find((f) => f.type === "text");
  const rest = list.fields.filter((f) => f !== lead && !hide.includes(f.key) && f.type !== "list" && f.type !== "group");
  // Its face is of the name as it will come out, not of the braces a pointer is written in.
  const name = lead ? shown(at(tie.resolved, `${k}.${lead.key}`) ?? row[lead.key]) : "";
  const face = <i className="sc-face" style={{ "--h": hueOf(name || list.key) } as React.CSSProperties}>{name.trim().slice(0, 1).toUpperCase() || "·"}</i>;
  return (
    <div className={cx(small ? "sc-chip" : "sc-card", star?.on && "is-star")}>
      <div className="sc-top">
        {star && !disabled ? <button type="button" className="sc-star" aria-pressed={star.on} title={star.label} onClick={star.choose}>{face}</button> : face}
        {lead && <Keyed k={`${k}.${lead.key}`} raw={row[lead.key]} tie={tie} disabled={disabled}><Words k={`${k}.${lead.key}`} raw={row[lead.key]} tie={tie} className="sc-name" aria-label={lead.label} disabled={disabled} placeholder={lead.label} onChange={(e) => onChange({ ...row, [lead.key]: e.target.value })} /></Keyed>}
        {!disabled && <button type="button" className="sc-x" aria-label={`Remove this ${list.itemLabel ?? "one"}`} onClick={(e) => leave(e.currentTarget, onRemove)}><X size={12} /></button>}
      </div>
      {star?.on && <span className="sc-badge"><MousePointer2 size={11} />{star.label}</span>}
      {rest.length > 0 && <div className="sc-parts">{rest.map((f) => <Part key={f.key} field={f} k={`${k}.${f.key}`} row={row} all={all} tie={tie} disabled={disabled} set={(v) => onChange({ ...row, [f.key]: v })} />)}</div>}
      {children}
    </div>
  );
}

/** "When they say … it says …": drawn as the exchange it is, with what the model does underneath its words. */
function Talk({ list, rows, all, tie, disabled, set }: { list: ListField; rows: Row[]; all: Record<string, unknown>; tie: Tie; disabled?: boolean; set: (rows: Row[]) => void }) {
  const f = (key: string) => list.fields.find((x) => x.key === key);
  const patch = (i: number, p: Row) => set(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <section className="sc-sect">
      <header><Glyph of={list} /><h3>{list.label}</h3><i>{rows.length || ""}</i>{!disabled && <Add list={list} rows={rows} add={(row) => set([...rows, row])} />}</header>
      <div className="sc-talk">
        {rows.map((r, i) => (
          <div key={i} className="sc-turn">
            <div className="sc-said"><Keyed k={`${list.key}.${i}.when`} raw={r.when} tie={tie} disabled={disabled}><Words k={`${list.key}.${i}.when`} raw={r.when} tie={tie} aria-label={f("when")?.label} disabled={disabled} placeholder="anything they say" onChange={(e) => patch(i, { when: e.target.value })} /></Keyed></div>
            <div className="sc-answer">
              <i className="sc-bot"><Bot size={14} /></i>
              <div className="sc-says">
                <Keyed k={`${list.key}.${i}.says`} raw={r.says} tie={tie} disabled={disabled}><Words k={`${list.key}.${i}.says`} raw={r.says} tie={tie} aria-label={f("says")?.label} disabled={disabled} placeholder="what it answers" onChange={(e) => patch(i, { says: e.target.value })} /></Keyed>
                {f("tool") && (
                  <div className={cx("sc-does", !!r.tool && "is-on")}>
                    <Part field={f("tool")!} k={`${list.key}.${i}.tool`} row={r} all={all} tie={tie} disabled={disabled} set={(v) => patch(i, { tool: v })} />
                    {!!r.tool && f("with") && <Keyed k={`${list.key}.${i}.with`} raw={r.with} tie={tie} disabled={disabled}><input className="w-in is-key" aria-label={f("with")!.label} disabled={disabled} placeholder={(f("with") as { placeholder?: string }).placeholder} spellCheck={false} value={String(r.with ?? "")} onChange={(e) => patch(i, { with: e.target.value })} /></Keyed>}
                  </div>
                )}
              </div>
              {!disabled && <button type="button" className="sc-x" aria-label="Remove this answer" onClick={(e) => leave(e.currentTarget, () => set(rows.filter((_, j) => j !== i)))}><X size={12} /></button>}
            </div>
          </div>
        ))}
        {!rows.length && !disabled && <button type="button" className="sc-empty" onClick={() => set([blankOf(list)])}><Plus size={13} />{list.itemLabel ?? "one"}</button>}
      </div>
    </section>
  );
}

function Scene({ fields, values, disabled, tie, look, deep, canReveal }: { fields: Field[]; values: Record<string, unknown>; disabled?: boolean; tie: Tie; look: Look | null; deep: boolean; canReveal: boolean }) {
  const lists = fields.filter((f): f is ListField => f.type === "list");
  const rowsOf = (l: ListField) => (Array.isArray(values[l.key]) ? (values[l.key] as Row[]) : []);
  const from = (f: Field) => (f.type === "select" && f.optionsFrom ? f.optionsFrom.split(".") : null);
  // The cast: a list something else chooses from. The choice made at the top ("who is using the app") is its star.
  const cast = lists.filter((l) => fields.some((f) => from(f)?.[0] === l.key) || lists.some((o) => o !== l && o.fields.some((f) => from(f)?.[0] === l.key)));
  const stars = fields.filter((f) => from(f) && cast.some((c) => c.key === from(f)![0]));
  // What belongs to a member of the cast: a list whose things each name one.
  const owned = lists.filter((l) => !cast.includes(l)).flatMap((l) => {
    const via = l.fields.find((f) => from(f) && cast.some((c) => c.key === from(f)![0]));
    return via ? [{ list: l, via, cast: from(via)![0], by: from(via)![1] }] : [];
  });
  const talks = lists.filter((l) => !cast.includes(l) && l.fields.some((f) => f.key === "when") && l.fields.some((f) => f.key === "says"));
  const tiles = lists.filter((l) => !cast.includes(l) && !owned.some((o) => o.list === l) && !talks.includes(l));
  const single = fields.filter((f) => f.type !== "list" && f.type !== "group" && !stars.includes(f));
  const made = (l: ListField, i: number) => (deep && look && Array.isArray((look.made as Row | null)?.[l.key]) ? ((look.made as Row)[l.key] as unknown[])[i] : null);
  const head = (l: ListField, rows: Row[], add: (row: Row) => void) => <header><Glyph of={l} /><h3>{l.label}</h3><i>{rows.length || ""}</i>{!disabled && <Add list={l} rows={rows} add={add} />}</header>;

  return (
    <>
      {single.length > 0 && (
        <div className="sc-facts">
          {single.map((f) => (f.type === "boolean" || f.type === "select" || f.type === "number" ? <Part key={f.key} field={f} k={f.key} row={values} all={values} tie={tie} disabled={disabled} set={(v) => tie.set(f.key, v)} /> : <label key={f.key} className="sc-fact" title={f.help}><Glyph of={f} size={13} /><small>{f.label}</small><Keyed k={f.key} raw={values[f.key]} tie={tie} disabled={disabled}><Cell field={f} value={values[f.key]} all={values} disabled={disabled} onChange={(v) => tie.set(f.key, v)} /></Keyed></label>))}
        </div>
      )}
      {fields.filter((f): f is Extract<Field, { type: "group" }> => f.type === "group").map((f) => (
        <section key={f.key} className="w-group"><h3><Glyph of={f} />{f.label}</h3><Facts fields={f.fields} prefix={f.key} values={values} disabled={disabled} tie={tie} look={look} deep={deep} canReveal={canReveal} /></section>
      ))}

      {cast.map((l) => {
        const rows = rowsOf(l);
        const set = (next: Row[]) => tie.set(l.key, next);
        return (
          <section key={l.key} className="sc-sect">
            {head(l, rows, (row) => set([...rows, row]))}
            <div className="sc-cards is-cast">
              {rows.map((r, i) => {
                const star = stars.find((s) => from(s)![0] === l.key);
                const mine = owned.filter((o) => o.cast === l.key);
                return (
                  <Card key={i} list={l} k={`${l.key}.${i}`} row={r} all={values} tie={tie} disabled={disabled} onChange={(row) => set(rows.map((x, j) => (j === i ? row : x)))} onRemove={() => set(rows.filter((_, j) => j !== i))} star={star ? { on: values[star.key] === r[from(star)![1]], label: star.label, choose: () => tie.set(star.key, r[from(star)![1]]) } : null}>
                    {mine.map((o) => {
                      const all = rowsOf(o.list);
                      const theirs = all.map((x, at) => ({ x, at })).filter(({ x }) => x[o.via.key] === r[o.by]);
                      const write = (next: Row[]) => tie.set(o.list.key, next);
                      return (
                        <div key={o.list.key} className="sc-owned">
                          <header><span><Glyph of={o.list} size={12} />{o.list.label}</span>{!disabled && (!o.list.max || all.length < o.list.max) && <button type="button" aria-label={`Add a ${o.list.itemLabel ?? "one"} for ${r[o.by] ?? "them"}`} onClick={() => write([...all, { ...blankOf(o.list), [o.via.key]: r[o.by] }])}><Plus size={12} /></button>}</header>
                          {theirs.map(({ x, at }) => <Card key={at} small list={o.list} k={`${o.list.key}.${at}`} row={x} all={values} tie={tie} disabled={disabled} hide={[o.via.key]} onChange={(row) => write(all.map((y, j) => (j === at ? row : y)))} onRemove={() => write(all.filter((_, j) => j !== at))} />)}
                        </div>
                      );
                    })}
                    {made(l, i) ? <Made of={made(l, i)} look={look!.id} path={[l.key, i]} canReveal={canReveal} /> : null}
                  </Card>
                );
              })}
            </div>
            {l.help && <p className="things-help">{l.help}</p>}
          </section>
        );
      })}

      {tiles.map((l) => {
        const rows = rowsOf(l);
        const set = (next: Row[]) => tie.set(l.key, next);
        return (
          <section key={l.key} className="sc-sect">
            {head(l, rows, (row) => set([...rows, row]))}
            <div className="sc-cards">
              {rows.map((r, i) => <Card key={i} list={l} k={`${l.key}.${i}`} row={r} all={values} tie={tie} disabled={disabled} onChange={(row) => set(rows.map((x, j) => (j === i ? row : x)))} onRemove={() => set(rows.filter((_, j) => j !== i))} />)}
              {!rows.length && !disabled && <button type="button" className="sc-empty" onClick={() => set([blankOf(l)])}><Plus size={13} />{l.itemLabel ?? "one"}</button>}
            </div>
            {l.help && rows.length > 0 && <p className="things-help">{l.help}</p>}
          </section>
        );
      })}

      {talks.map((l) => <Talk key={l.key} list={l} rows={rowsOf(l)} all={values} tie={tie} disabled={disabled} set={(next) => tie.set(l.key, next)} />)}
    </>
  );
}

/**
 * Keys the setup's form does not declare. A scenario can carry anything else the system should be steered by: a key is
 * typed with dots for its place ("billing.prefill.country"), and holds a value or follows another key.
 */
function Free({ fields, values, disabled, tie, onDrop }: { fields: Field[]; values: Record<string, unknown>; disabled?: boolean; tie: Tie; onDrop: (key: string) => void }) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const free = freeOf(fields, values);
  const rows = tie.keys.filter((k) => !k.declared && k.key.split(".")[0] in free);
  const ok = /^[A-Za-z_][\w-]*(\.[\w-]+)*$/.test(name.trim()) && at(values, name.trim()) === undefined && !fields.some((f) => f.key === name.trim().split(".")[0]);
  const add = () => ok && (tie.set(name.trim(), typed(value)), setName(""), setValue(""));
  if (disabled && !rows.length) return null;
  return (
    <section className="things w-free">
      <header><h3>More keys</h3><i>{rows.length}</i></header>
      {rows.map((k) => {
        const parts = k.key.split(".");
        return (
          <div key={k.key} className="free-row">
            <code>{parts.slice(0, -1).map((p, i) => <span key={i}>{p}.</span>)}<b>{parts.at(-1)}</b></code>
            <Keyed k={k.key} raw={k.raw} tie={{ ...tie, showKeys: false }} disabled={disabled}>
              <Words k={k.key} raw={k.raw} tie={tie} aria-label={k.key} disabled={disabled} onChange={(e) => tie.set(k.key, typed(e.target.value))} />
            </Keyed>
            {!disabled ? <button type="button" className="things-x" aria-label={`Remove ${k.key}`} onClick={() => onDrop(k.key)}><X size={12} /></button> : <span />}
          </div>
        );
      })}
      {!disabled && (
        <div className="free-row is-new">
          <input className="w-in is-key" aria-label="New key" placeholder="a.key.inside.another" spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
          <input className="w-in" aria-label="Its value" placeholder="value" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
          <button type="button" className="things-x is-add" aria-label="Add this key" disabled={!ok} onClick={add}><Plus size={12} /></button>
        </div>
      )}
    </section>
  );
}

/** Every key of the scenario: what it comes to, what it follows, and which journeys of this starting point use it. */
function Keys({ keys, setup, saved, look, deep, canReveal }: { keys: ScenarioKey[]; setup: StartSetup; saved: StartPoint | null; look: Look | null; deep: boolean; canReveal: boolean }) {
  const toast = useToast();
  const [all, setAll] = useState(false);
  const usedBy = (key: string) => (setup.uses[key] ?? []).filter((j) => j.preset === (saved?.id ?? null));
  const copy = (key: string) => navigator.clipboard.writeText(`{{${key}}}`).then(() => toast(`Copied {{${key}}}`, { tone: "success" }), () => {});
  const provided = Object.entries(setup.provides);
  // On the product's side, the keys that matter are the ones journeys lean on; the rest are one press away.
  const visible = deep || all ? keys : keys.filter((k) => usedBy(k.key).length > 0 || k.to);
  if (!provided.length && !keys.length) return null;
  return (
    <section className="gives keys">
      <h3>Keys</h3>
      {provided.map(([name, v]) => {
        const got = look?.vars.find((x) => x.name === name);
        const used = usedBy(name);
        return (
          <div key={name} className="key-row">
            <button type="button" className="var" title={`Copy {{${name}}}`} onClick={() => void copy(name)}>{v.label}</button>
            {deep && <code className="gives-name">{name}</code>}
            {got && look ? <Value value={got.secret ? { $secret: true } : got.value} look={look.id} at={{ name }} canReveal={canReveal} /> : <i className="key-made">made each run</i>}
            {used.length > 0 && <UsedBy journeys={used} />}
          </div>
        );
      })}
      {visible.map((k) => (
        <div key={k.key} className="key-row">
          <button type="button" className={cx("key-name", deep && "is-code")} title={`Copy {{${k.key}}}`} onClick={() => void copy(k.key)}>{deep ? k.key : k.label}</button>
          {k.to ? <span className="key-to"><ArrowRight size={11} />{k.to}</span> : null}
          <i className="key-value">{k.secret ? "••••" : shown(k.value)}</i>
          {usedBy(k.key).length > 0 && <UsedBy journeys={usedBy(k.key)} />}
        </div>
      ))}
      {!deep && visible.length < keys.length && <button type="button" className="deep-open" onClick={() => setAll(true)}><ChevronRight size={13} />All {keys.length} keys</button>}
    </section>
  );
}

function UsedBy({ journeys }: { journeys: { id: string; name: string }[] }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <button type="button" className="count key-used" title={plural(journeys.length, "journey") + " use this"} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>{journeys.length}</button>
      <Popover anchor={anchor} onClose={() => setAnchor(null)} align="end" className="keypick">
        <div className="keypick-list">{journeys.map((j) => <button key={j.id} type="button" onClick={() => navigate(journeyPath(j.id))}><b>{j.name}</b></button>)}</div>
      </Popover>
    </>
  );
}

/** The setup's stages in the order they run. After a try each shows how long it took, and which one failed. */
function Stages({ parts, look, running, failed }: { parts: StartPart[]; look: Look | null; running: boolean; failed: boolean }) {
  const order = (["ready", "seed", "enter", "release", "prepare"] as StartPart[]).filter((p) => parts.includes(p));
  return (
    <ol className={cx("stages", running && "is-running")} aria-label="How this data is made">
      {order.map((p, i) => {
        const ran = look?.stages.find((s) => s.name === p);
        return (
          <li key={p} className={cx(ran && (ran.ok ? "is-ok" : "is-bad"), !ran && look && failed && "is-skipped")} style={{ "--i": i } as React.CSSProperties}>
            <span className="stage-dot">{ran?.ok ? <Check size={10} strokeWidth={3} /> : ran ? <X size={10} strokeWidth={3} /> : null}</span>
            <b>{PART[p]}</b>
            {ran && <i>{seconds(ran.ms)}</i>}
          </li>
        );
      })}
    </ol>
  );
}

function Since({ at }: { at: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return <>{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</>;
}

export function Starts({ reloadProject }: { reloadProject: () => void }) {
  const project = useProject();
  const toast = useToast();
  const lens = useLens();
  const { query } = useLocation();
  const data = useData(() => api.starts(), []);
  useEffect(() => socket.on((m) => m.t === "journeys" && data.reload()), []); // eslint-disable-line react-hooks/exhaustive-deps
  const { manage: canEdit, reveal: canReveal, edit: canTry } = useCan();
  const setups = data.data?.setups ?? [];

  // "kitchen/market-day" is one that exists; "kitchen/" is a new one not saved yet.
  const key = query.get("s") ?? (setups[0] ? `${setups[0].id}/${setups[0].presets[0]?.id ?? ""}` : "");
  const [use, id] = key.split("/");
  const setup = setups.find((s) => s.id === use) ?? null;
  const saved: StartPoint | null = setup?.presets.find((p) => p.id === id) ?? null;
  const base = useMemo<Draft | null>(() => (setup ? (saved ? { name: saved.label, description: saved.description, values: merge(defaults(setup), saved.values) } : { name: "", description: "", values: defaults(setup) }) : null), [setup, saved]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tried, setTried] = useState<TryResult | null>(null);
  const [busy, setBusy] = useState<"" | "save" | "try" | "hold" | "clean">("");
  const [deepOpen, setDeepOpen] = useState(false);
  useEffect(() => (setDraft(null), setTried(null)), [key]);
  const now = draft ?? base;
  const dirty = !!draft && !same(draft, base);
  const edit = (patch: Partial<Draft>) => now && setDraft({ ...now, ...patch });
  const setValue = (k: string, v: unknown) => now && edit({ values: put(now.values, k, v) });
  // The scenario as it will be handed over: every key followed. Problems are said as they are made, not at Save.
  const followed = useMemo(() => (now && setup ? resolve(now.values, { later: (name) => name in setup.provides }) : null), [now, setup]);
  const keys = useMemo(() => (now && setup && followed ? keysOf(setup.fields, now.values, followed.values) : []), [now, setup, followed]);
  const ar = project.viewports[0]?.width && project.viewports[0]?.height ? project.viewports[0].width / project.viewports[0].height : 1.6;
  // The developer's side shows what was made; anyone can open it for one look.
  const deep = lens === "dev" || deepOpen;
  const held = (data.data?.held ?? []).filter((h) => h.setup === use);
  // What there is to look at: data being held wins over the last try, because it still exists.
  const look: Look | null = held.find((h) => h.name === (now?.name ?? "")) ?? held[0] ?? tried?.look ?? null;

  const done = () => (data.reload(), reloadProject());
  const save = async (as?: string) => {
    if (!setup || !now) return;
    setBusy("save");
    try {
      const out = await api.saveStart({ id: as === undefined ? saved?.id : undefined, setup: setup.id, name: as ?? now.name, description: now.description, values: now.values });
      setDraft(null);
      done();
      setQuery({ s: `${setup.id}/${out.id}` });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
    setBusy("");
  };
  const attempt = async (hold: boolean) => {
    if (!setup || !now) return;
    setBusy(hold ? "hold" : "try");
    if (!hold) setTried(null);
    try {
      const out = hold ? await api.holdStart({ setup: setup.id, name: now.name, values: now.values }) : await api.tryStart({ setup: setup.id, values: now.values, like: saved?.id });
      if (hold) (out.ok ? (setDeepOpen(true), data.reload()) : toast([out.error, out.hint].filter(Boolean).join(" "), { tone: "error" }));
      else setTried(out);
    } catch (e) {
      if (hold) toast((e as Error).message, { tone: "error" });
      else setTried({ ok: false, error: (e as Error).message, hint: null });
    }
    setBusy("");
  };

  if (data.data && !setups.length)
    return <Empty title="No starting data">Add a setup to <code>journey.config.mjs</code>: the functions that make an account or some records before a journey begins.</Empty>;

  const lists = (setup?.fields.filter((f) => f.type === "list") ?? []) as Extract<Field, { type: "list" }>[];
  const tie: Tie = { keys, resolved: followed?.values ?? {}, set: setValue, showKeys: lens === "dev" };
  // A journey that leans on a key this scenario no longer has would fail at that step: said here, before it runs.
  const orphans = setup && saved && followed ? Object.entries(setup.uses).flatMap(([k, js]) => (k in setup.provides || at(followed.values, k) !== undefined ? [] : js.filter((j) => j.preset === saved.id).map((j) => `“${j.name}” uses {{${k}}}, which is not a key here.`))) : [];
  const problems = [...new Set([...(followed?.problems ?? []), ...(dirty ? [] : saved?.problems ?? []), ...orphans])];
  const madeRest = look && look.made && typeof look.made === "object" ? Object.fromEntries(Object.entries(look.made as Row).filter(([k, v]) => !(Array.isArray(v) && lists.some((l) => l.key === k)))) : null;

  return (
    <div className="pages starts">
      <nav className="pages-list" aria-label="Starting points">
        {setups.map((s) => (
          <div key={s.id}>
            <h2 title={s.ready.ok ? "Ready to make data" : s.ready.message}><i className={cx("starts-dot", !s.ready.ok && "is-off")} />{s.label}</h2>
            {s.presets.map((p) => (
              <button key={p.id} type="button" className={cx("start-row", key === `${s.id}/${p.id}` && "is-on", p.problems.length > 0 && "is-bad")} onClick={() => setQuery({ s: `${s.id}/${p.id}` })}>
                <b>{p.label}</b>
                {p.journeys.length > 0 && <i className="count" title={plural(p.journeys.length, "journey") + " begin here"}>{p.journeys.length}</i>}
                <span>{p.problems[0] ?? p.summary}</span>
              </button>
            ))}
            {canEdit && <button type="button" className={cx("start-row is-new", key === `${s.id}/` && "is-on")} onClick={() => setQuery({ s: `${s.id}/` })}><b><Plus size={12} />New</b></button>}
          </div>
        ))}
        {(data.data?.broken.length ?? 0) > 0 && <h2>Unreadable</h2>}
        {data.data?.broken.map((b) => <div key={b.id} className="start-row is-bad" title={b.problem}><b>{b.id}</b><span>{b.problem}</span></div>)}
        {(data.data?.lost.length ?? 0) > 0 && <h2>Journeys without theirs</h2>}
        {data.data?.lost.map((j) => <button key={j.id} type="button" className="start-row is-bad" onClick={() => navigate(journeyPath(j.id))} title={`Starts from “${j.preset}”, which is gone`}><b>{j.name}</b><span>{j.preset}</span></button>)}
        {(data.data?.leftovers ?? 0) > 0 && (
          <div className="starts-left">
            <span>{plural(data.data!.leftovers, "set")} of test data left by runs that were cut short</span>
            <Button size="sm" busy={busy === "clean"} onClick={async () => { setBusy("clean"); const r = await api.releaseStarts().catch((e) => ({ released: 0, failed: [{ message: (e as Error).message }] })); toast(r.failed.length ? r.failed[0].message : `Removed ${r.released}`, { tone: r.failed.length ? "error" : "success" }); setBusy(""); data.reload(); }}>Remove</Button>
          </div>
        )}
      </nav>

      {setup && now && (
        <main className="pages-main">
          {!setup.ready.ok && (
            <div className="starts-down" role="alert">
              <b>{setup.ready.message ?? `${setup.label} is not ready.`}</b>
              {setup.ready.fix && <code>{setup.ready.fix}</code>}
              <Button size="sm" onClick={() => data.reload()}>Check again</Button>
            </div>
          )}
          <header className="starts-head">
            <div className="starts-title">
              <input className="starts-name" aria-label="Name" placeholder="Name this starting point" value={now.name} disabled={!canEdit} onChange={(e) => edit({ name: e.target.value })} />
              <textarea className="starts-desc" rows={1} aria-label="Description" placeholder="What is true when a journey begins here" value={now.description} disabled={!canEdit} onChange={(e) => edit({ description: e.target.value.replace(/\n/g, " ") })} />
            </div>
            <div className="starts-acts">
              {saved && canEdit && (
                <MenuButton label="More" align="end" items={[
                  { label: "Duplicate", icon: <Copy size={14} />, onSelect: () => void save(`${now.name} copy`) },
                  ...(saved.shipped ? [] : [{ label: saved.journeys.length ? `Delete (${plural(saved.journeys.length, "journey")} begin here)` : "Delete", icon: <Trash2 size={14} />, danger: true, onSelect: () => void api.deleteStart(saved.id).then(() => (done(), setQuery({ s: null })), (e) => toast((e as Error).message, { tone: "error" })) }]),
                ]}><MoreHorizontal size={15} /></MenuButton>
              )}
              {canEdit && setup.parts.includes("seed") && <Button size="sm" icon={<Timer size={13} />} busy={busy === "hold"} disabled={!!busy || !setup.ready.ok} title="Make this data and keep it, so you can sign in to the app yourself. Removed when you release it, or after 30 minutes." onClick={() => attempt(true)}>Hold</Button>}
              {canTry && <Button size="sm" icon={<Play size={13} />} busy={busy === "try"} disabled={!!busy || !setup.ready.ok} title="Make this data, open the app with it, and remove it again" onClick={() => attempt(false)}>Try</Button>}
              {canEdit && <Button size="sm" variant="primary" busy={busy === "save"} disabled={!!busy || !now.name.trim() || (!!saved && !dirty)} onClick={() => save()}>{saved ? "Save" : "Create"}</Button>}
            </div>
          </header>

          {canTry && <Stages parts={setup.parts} look={tried?.look ?? null} running={busy === "try"} failed={!!tried && !tried.ok} />}
          {tried && !tried.ok && <p className="starts-result is-failed">{tried.error}{tried.hint && <code>{tried.hint}</code>}</p>}

          <div className="starts-body">
            <div className="world">
              <Scene fields={setup.fields} values={now.values} disabled={!canEdit} tie={tie} look={look} deep={deep} canReveal={canReveal} />
              <Free fields={setup.fields} values={now.values} disabled={!canEdit} tie={tie} onDrop={(k) => edit({ values: drop(now.values, k) })} />
              {!setup.fields.length && <p className="muted small">This setup takes no values.</p>}
              {problems.length > 0 && <ul className="starts-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
            </div>

            <aside className="starts-side">
              {canTry && <div className={cx("pages-shot starts-shot", tried && !tried.ok && "is-failed")} style={{ aspectRatio: String(ar) }}>
                {busy === "try" ? <span className="spinner is-lg" /> : tried?.shot ? <img src={tried.shot} alt="The app with this starting data" /> : <button type="button" className="starts-shot-try" disabled={!!busy || !setup.ready.ok} onClick={() => attempt(false)}><Play size={18} /></button>}
              </div>}
              {tried?.url && <p className="starts-url">{tried.url.replace(/^https?:\/\//, "")}</p>}

              {held.map((h) => (
                <div key={h.id} className="held">
                  <header><i className="held-dot" /><b>Held{h.name ? ` · ${h.name}` : ""}</b><span><Since at={h.since} /></span><Button size="sm" onClick={() => void api.releaseHeld(h.id).then(() => data.reload())}>Release</Button></header>
                  <p>It exists now. Sign in at <a href={project.baseURL} target="_blank" rel="noreferrer">{project.baseURL.replace(/^https?:\/\//, "")}</a> with an account below.</p>
                </div>
              ))}

              <Keys keys={keys} setup={setup} saved={saved} look={look} deep={deep} canReveal={canReveal} />

              {look && madeRest && Object.keys(madeRest).length > 0 && deep && (
                <section className="gives">
                  <h3>Also made</h3>
                  <Made of={madeRest} look={look.id} path={[]} canReveal={canReveal} />
                </section>
              )}

              {look && !deep && (look.made !== null || look.vars.length > 0) && (
                <button type="button" className="deep-open" onClick={() => setDeepOpen(true)}><ChevronRight size={13} />What was made</button>
              )}

              {deep && (
                <section className="gives is-dev">
                  <h3>In the project</h3>
                  <div><FileJson size={12} /><code>{saved && !saved.shipped ? `${setup.dir}/${saved.id}.start.json` : saved ? `journey.config.mjs · setups.${setup.id}.presets.${saved.id}` : `${setup.dir}/`}</code></div>
                  <div><code>setups.{setup.id}</code><span className="muted">{setup.parts.join(" · ")}</span></div>
                </section>
              )}

              {saved && saved.journeys.length > 0 && (
                <section className="gives">
                  <h3>Begins here</h3>
                  <div className="starts-used">{saved.journeys.map((j) => <button key={j.id} type="button" onClick={() => navigate(journeyPath(j.id))}>{j.name}</button>)}</div>
                </section>
              )}
            </aside>
          </div>
        </main>
      )}
    </div>
  );
}
