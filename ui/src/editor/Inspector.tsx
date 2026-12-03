// The right-hand panel: the selected step (or the start), in plain controls.
import { AddressInput } from "../AddressInput";
import { Ban, Braces, CircleCheck, Clapperboard, Crosshair, Eraser, Eye, EyeOff, Link2, MousePointerClick, Plus, RotateCcw, Trash2, Type, X } from "lucide-react";
import { useState } from "react";
import { useProject } from "../App";
import { api } from "../lib/api";
import { socket } from "../lib/socket";
import type { Action, Check, CheckType, Field, Journey, Locator, RunSummary, SetupInfo, Step } from "../lib/types";
import { ago, cx, describeCheck, describeLocator, describeStep, duration } from "../lib/util";
import { Button, CommitInput, IconButton, Labeled, MenuButton, type MenuItem, StatusDot, Switch } from "../ui";
import { ACTION_ICON } from "./StepList";
import { FilmPlayer } from "./FilmPlayer";
import type { Editor } from "./useEditor";

const ACTIONS: { value: Action; label: string }[] = [
  { value: "click", label: "Click" },
  { value: "fill", label: "Type into a field" },
  { value: "select", label: "Choose from a dropdown" },
  { value: "check", label: "Tick a box" },
  { value: "uncheck", label: "Untick a box" },
  { value: "press", label: "Press a key" },
  { value: "hover", label: "Hover" },
  { value: "goto", label: "Go to an address" },
  { value: "expect", label: "Only check the page" },
];

const LOCATOR_KINDS: { key: keyof Locator; label: string; hint: string }[] = [
  { key: "role", label: "Role and name", hint: "A button, link, checkbox… by what it says" },
  { key: "label", label: "Field label", hint: "The text next to a field" },
  { key: "text", label: "Text", hint: "Any element showing this text" },
  { key: "placeholder", label: "Placeholder", hint: "The hint text inside a field" },
  { key: "testId", label: "Test id", hint: "A data-testid attribute" },
  { key: "css", label: "CSS selector", hint: "Last resort: breaks when markup changes" },
];
const ROLES = ["button", "link", "textbox", "checkbox", "radio", "combobox", "tab", "menuitem", "heading", "switch", "option", "img", "listitem", "dialog"];
const kindOf = (l: Locator) => (LOCATOR_KINDS.find((k) => l[k.key] !== undefined)?.key ?? "text") as keyof Locator;

export function useVarLabels(doc: Journey | null) {
  const project = useProject();
  const setup = project.setups.find((s) => s.id === doc?.setup?.use);
  return { setup, labels: Object.fromEntries(Object.entries(setup?.provides ?? {}).map(([k, v]) => [k, v.label])) as Record<string, string> };
}

// ---- locator ---------------------------------------------------------------------------------

function LocatorEditor({ value, onChange, onClose }: { value: Locator | undefined; onChange: (l: Locator) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<Locator>(value ?? { text: "" });
  const kind = kindOf(draft);
  const main = String(draft[kind] ?? "");
  const valid = kind === "role" ? !!draft.role : !!main.trim();
  return (
    <div className="loc-edit">
      <Labeled label="Find it by">
        <select className="input" value={kind} onChange={(e) => setDraft(e.target.value === "role" ? { role: "button", name: draft.name ?? main } : { [e.target.value]: kind === "role" ? draft.name ?? "" : main })}>
          {LOCATOR_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
        </select>
      </Labeled>
      {kind === "role" ? (
        <div className="grid-2">
          <Labeled label="Role">
            <select className="input" value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value })}>
              {[...new Set([draft.role!, ...ROLES])].map((r) => <option key={r}>{r}</option>)}
            </select>
          </Labeled>
          <Labeled label="Name"><input className="input" value={draft.name ?? ""} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Sign in" /></Labeled>
        </div>
      ) : (
        <Labeled label={LOCATOR_KINDS.find((k) => k.key === kind)!.label} hint={LOCATOR_KINDS.find((k) => k.key === kind)!.hint}>
          <input className={cx("input", (kind === "css" || kind === "testId") && "is-mono")} value={main} onChange={(e) => setDraft({ ...draft, [kind]: e.target.value })} autoFocus />
        </Labeled>
      )}
      <div className="row is-end">
        <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button size="sm" variant="primary" disabled={!valid} onClick={() => (onChange(draft), onClose())}>Use this</Button>
      </div>
    </div>
  );
}

function TargetCard({ ed, target, code, alternatives, onChange, onPick, canEdit, what }: { ed: Editor; target: Locator | undefined; code?: string; alternatives?: Locator[]; onChange: (l: Locator) => void; onPick: () => void; canEdit: boolean; what: string }) {
  const [editing, setEditing] = useState(false);
  const live = ed.live?.status === "live";
  if (editing) return <LocatorEditor value={target} onChange={onChange} onClose={() => setEditing(false)} />;
  return (
    <div className={cx("target", !target && "is-missing")}>
      <div className="target-main">
        <Crosshair size={14} />
        <div>
          <div className="target-name">{target ? describeLocator(target) : `No ${what} chosen`}</div>
          {code && <code className="target-code" title={code}>{code.replace(/^page\./, "")}</code>}
        </div>
      </div>
      {canEdit && (
        <div className="row">
          <Button size="sm" icon={<MousePointerClick size={13} />} onClick={onPick} disabled={!live} title={live ? "Click the element in the live page" : "Open the live page first: press Record"}>Pick on page</Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>Edit</Button>
          {alternatives && alternatives.length > 0 && (
            <MenuButton variant="button" label="Other ways to find it" className="btn-sm btn-ghost" items={alternatives.map((a) => ({ label: describeLocator(a), onSelect: () => onChange(a) }))}>Other ways</MenuButton>
          )}
        </div>
      )}
    </div>
  );
}

/** A value box that can hold a named value from the starting data. */
function ValueInput({ value, onCommit, setup, placeholder, secretWarning }: { value: string; onCommit: (v: string) => void; setup?: SetupInfo; placeholder?: string; secretWarning?: boolean }) {
  const named = /^\{\{\s*([\w.-]+)\s*\}\}$/.exec(value)?.[1];
  const provides = Object.entries(setup?.provides ?? {});
  const items: MenuItem[] = provides.map(([name, v]) => ({ label: v.label, hint: v.secret ? "hidden" : undefined, checked: named === name, onSelect: () => onCommit(`{{${name}}}`) }));
  return (
    <>
      <div className="value-row">
        {named ? (
          <div className="value-named">
            <span className="var">{setup?.provides[named]?.label ?? named}</span>
            
            <IconButton label="Type text instead" onClick={() => onCommit("")}><X size={13} /></IconButton>
          </div>
        ) : (
          <CommitInput value={value} onCommit={onCommit} placeholder={placeholder ?? "Text to type"} />
        )}
        {provides.length > 0 && <MenuButton label="Use a named value" align="end" items={[{ heading: "From the starting data" }, ...items]}><Braces size={15} /></MenuButton>}
      </div>
      {secretWarning && !named && value && <p className="warn-note">This looks like a password typed by hand. It is saved in the journey file as written. Prefer a named value.</p>}
    </>
  );
}

// ---- checks ----------------------------------------------------------------------------------

const CHECK_LABEL: Record<CheckType, string> = { text: "The page shows text", absent: "The page does not show text", visible: "An element is visible", hidden: "An element is gone", enabled: "A control is enabled", disabled: "A control is disabled", url: "The address is", value: "A field contains" };
const CHECK_ICON: Record<CheckType, React.ReactNode> = { text: <Type size={14} />, absent: <Eraser size={14} />, visible: <Eye size={14} />, hidden: <EyeOff size={14} />, enabled: <CircleCheck size={14} />, disabled: <Ban size={14} />, url: <Link2 size={14} />, value: <Braces size={14} /> };

function CheckRow({ ed, step, check, canEdit, onPick, result }: { ed: Editor; step: Step; check: Check; canEdit: boolean; onPick: () => void; result?: { status: string; error?: string } }) {
  const [open, setOpen] = useState(false);
  const set = (patch: Partial<Check>, key?: string) => ed.updateCheck(step.id, check.id, patch, key);
  return (
    <li className={cx("check-item", open && "is-open", result && `is-${result.status}`)}>
      <div className="check-head">
        <button type="button" className="check-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="check-ico">{CHECK_ICON[check.type]}</span>
          <span>{describeCheck(check)}</span>
        </button>
        {result && <StatusDot status={result.status} />}
        {canEdit && <IconButton label="Remove check" onClick={() => ed.removeCheck(step.id, check.id)}><X size={14} /></IconButton>}
      </div>
      {result?.status === "failed" && result.error && <p className="check-error">{result.error}</p>}
      {open && (
        <div className="check-body">
          <Labeled label="What should be true">
            <select className="input" disabled={!canEdit} value={check.type} onChange={(e) => {
              const type = e.target.value as CheckType;
              set(type === "text" || type === "absent" ? { type, text: check.text ?? "", target: undefined, url: undefined, value: undefined } : type === "url" ? { type, url: check.url ?? "", target: undefined, text: undefined, value: undefined } : { type, target: check.target, text: undefined, url: undefined, value: type === "value" ? check.value ?? "" : undefined });
            }}>
              {(Object.keys(CHECK_LABEL) as CheckType[]).map((t) => <option key={t} value={t}>{CHECK_LABEL[t]}</option>)}
            </select>
          </Labeled>
          {(check.type === "text" || check.type === "absent") && (
            <>
              <Labeled label="Text"><CommitInput value={check.text ?? ""} onCommit={(text) => set({ text })} disabled={!canEdit} /></Labeled>
              <label className="inline"><Switch label="Match the whole text exactly" checked={check.exact !== false} onChange={(v) => set({ exact: v ? undefined : false })} /> Match the whole text exactly</label>
            </>
          )}
          {check.type === "url" && <Labeled label="Address" hint="A path such as /inventory. Use * for any part."><CommitInput value={check.url ?? ""} onCommit={(url) => set({ url })} className="is-mono" disabled={!canEdit} /></Labeled>}
          {(check.type === "visible" || check.type === "hidden" || check.type === "enabled" || check.type === "disabled" || check.type === "value") && <TargetCard ed={ed} target={check.target} code={ed.code[check.id]} onChange={(target) => set({ target })} onPick={onPick} canEdit={canEdit} what="element" />}
          {check.type === "value" && <Labeled label="Contains"><CommitInput value={check.value ?? ""} onCommit={(value) => set({ value })} disabled={!canEdit} /></Labeled>}
          <Labeled label="Name" hint="Optional. How this check reads in the list."><CommitInput value={check.label ?? ""} onCommit={(label) => set({ label: label || undefined })} placeholder={describeCheck({ ...check, label: undefined })} disabled={!canEdit} /></Labeled>
        </div>
      )}
    </li>
  );
}

// ---- step ------------------------------------------------------------------------------------

export function StepPanel({ ed, step, index, canEdit, onPickCheck, onPickTarget }: { ed: Editor; step: Step; index: number; canEdit: boolean; onPickCheck: (stepId: string, checkId?: string) => void; onPickTarget: (stepId: string) => void }) {
  const { setup, labels } = useVarLabels(ed.doc);
  const run = ed.activeRun ?? ed.viewRun;
  const result = run?.steps.find((s) => s.id === step.id);
  const set = (patch: Partial<Step>, label?: string, key?: string) => ed.updateStep(step.id, patch, label, key);
  const needsTarget = !["goto", "expect"].includes(step.action) && !(step.action === "press");
  const live = ed.live?.status === "live";
  const addMenu: MenuItem[] = [
    { label: "Point at it in the live page", icon: <MousePointerClick size={14} />, onSelect: () => onPickCheck(step.id), disabled: !live, hint: live ? "C" : "needs Record" },
    "divider",
    { label: "The page shows text…", icon: CHECK_ICON.text, onSelect: () => ed.addCheck(step.id, { type: "text", text: "Text to look for" }) },
    { label: "The page does not show text…", icon: CHECK_ICON.absent, onSelect: () => ed.addCheck(step.id, { type: "absent", text: "Text that should not be there" }) },
    { label: "The address is…", icon: CHECK_ICON.url, onSelect: () => ed.addCheck(step.id, { type: "url", url: "/" }) },
    { label: "An element is gone…", icon: CHECK_ICON.hidden, onSelect: () => ed.addCheck(step.id, { type: "hidden" }) },
    { label: "A control is enabled…", icon: CHECK_ICON.enabled, onSelect: () => ed.addCheck(step.id, { type: "enabled" }) },
    { label: "A control is disabled…", icon: CHECK_ICON.disabled, onSelect: () => ed.addCheck(step.id, { type: "disabled" }) },
  ];
  return (
    <div className="panel">
      <header className="panel-head">
        <span className="panel-kicker">{ACTION_ICON[step.action]} Step {index + 1}</span>
        <CommitInput className="panel-title" value={step.label ?? ""} placeholder={describeStep({ ...step, label: undefined }, labels)} onCommit={(label) => set({ label: label || undefined }, "Rename step")} disabled={!canEdit} aria-label="Step name" />
      </header>

      <section className="panel-section">
        <Labeled label="Action">
          <select className="input" value={step.action} disabled={!canEdit} onChange={(e) => {
            const action = e.target.value as Action;
            set({ action, ...(action === "press" && !step.key ? { key: "Enter" } : {}), ...(action === "goto" && !step.url ? { url: "/" } : {}), ...((action === "fill" || action === "select") && step.value === undefined ? { value: "" } : {}) }, "Change action");
          }}>
            {ACTIONS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
          </select>
        </Labeled>
        {(needsTarget || (step.action === "press" && step.target)) && (
          <div className="field">
            <span className="field-label">Target</span>
            <TargetCard ed={ed} target={step.target} code={ed.code[step.id]} alternatives={ed.alternatives[step.id]} onChange={(target) => set({ target }, "Change target")} onPick={() => onPickTarget(step.id)} canEdit={canEdit} what="control" />
          </div>
        )}
        {step.action === "fill" && <div className="field"><span className="field-label">Value</span><ValueInput value={step.value ?? ""} onCommit={(value) => set({ value }, "Change text")} setup={setup} secretWarning={/password/i.test(describeLocator(step.target))} /></div>}
        {step.action === "select" && <div className="field"><span className="field-label">Which option</span><ValueInput value={step.value ?? ""} onCommit={(value) => set({ value }, "Change option")} setup={setup} placeholder="The option's text" /></div>}
        {step.action === "press" && <Labeled label="Key" hint="For example Enter, Escape, Tab or Control+K"><CommitInput value={step.key ?? ""} onCommit={(key) => set({ key }, "Change key")} disabled={!canEdit} /></Labeled>}
        {step.action === "goto" && <Labeled label="Address" hint="A path in your app, such as /settings"><AddressInput className="is-mono" value={step.url ?? ""} onCommit={(url) => set({ url }, "Change address")} disabled={!canEdit} /></Labeled>}
      </section>

      <section className="panel-section">
        <div className="section-head">
          <h3>Checks</h3>
          {canEdit && <MenuButton label="Add a check" align="end" items={addMenu}><Plus size={15} /></MenuButton>}
        </div>
        {step.expect?.length ? (
          <ul className="check-list">
            {step.expect.map((c, i) => <CheckRow key={c.id} ed={ed} step={step} check={c} canEdit={canEdit} onPick={() => onPickCheck(step.id, c.id)} result={result?.checks[i]} />)}
          </ul>
        ) : (
          <p className="muted small">None yet.</p>
        )}
        {canEdit && (
          <Button size="sm" icon={<MousePointerClick size={13} />} disabled={!live} onClick={() => onPickCheck(step.id)} title={live ? "" : "Open the live page first: press Record"}>
            {live ? "Pick on page" : "Record to pick"}
          </Button>
        )}
      </section>

      <section className="panel-section">
        <details className="more">
          <summary>More</summary>
          <Labeled label="Note" hint="For teammates. Not used when running."><CommitInput multiline value={step.note ?? ""} onCommit={(note) => set({ note: note || undefined }, "Edit note")} placeholder="Why this step matters" /></Labeled>
          <Labeled label="Wait up to" hint="Seconds before this step counts as failed. Leave empty for the project default.">
            <CommitInput type="number" min={1} max={120} value={step.timeout ? String(step.timeout / 1000) : ""} onCommit={(v) => set({ timeout: v ? Number(v) * 1000 : undefined }, "Change wait")} placeholder="8" disabled={!canEdit} />
          </Labeled>
          <label className="inline"><Switch label="Skip this step in runs" checked={!!step.skip} onChange={(skip) => set({ skip }, skip ? "Skip step" : "Include step")} /> Skip this step in runs</label>
        </details>
      </section>

      {canEdit && (
        <footer className="panel-foot">
          <Button size="sm" variant="ghost" onClick={() => ed.duplicateStep(step.id)}>Duplicate</Button>
          <Button size="sm" variant="ghost" className="is-danger" icon={<Trash2 size={13} />} onClick={() => ed.removeStep(step.id)}>Delete step</Button>
        </footer>
      )}
    </div>
  );
}

// ---- start -----------------------------------------------------------------------------------

/** Keeps a journey's own adjustments as a starting point other journeys can begin from too. */
function SaveAsStart({ setup, values, onSaved }: { setup: string; values: Record<string, unknown>; onSaved: (id: string) => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const save = async () => {
    try {
      onSaved((await api.saveStart({ setup, name, description: "", values })).id);
      window.dispatchEvent(new Event("studio:project"));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <form className="save-as" onSubmit={(e) => (e.preventDefault(), void save())}>
      <input className="input" aria-label="Name for a new starting point" placeholder="Save as a starting point…" value={name} onChange={(e) => (setName(e.target.value), setError(""))} />
      <Button size="sm" type="submit" disabled={!name.trim()}>Save</Button>
      {error && <span className="field-hint is-failed">{error}</span>}
    </form>
  );
}


export function StartPanel({ ed, canEdit }: { ed: Editor; canEdit: boolean }) {
  const project = useProject();
  const doc = ed.doc!;
  const setup = project.setups.find((s) => s.id === doc.setup?.use);
  const preset = setup?.presets.find((p) => p.id === doc.setup?.preset);
  const values = { ...Object.fromEntries((setup?.fields ?? []).filter((f) => f.default !== undefined).map((f) => [f.key, f.default])), ...(preset?.values ?? {}), ...(doc.setup?.values ?? {}) } as Record<string, unknown>;
  const edited = !!doc.setup?.values && Object.keys(doc.setup.values).length > 0;
  const setDoc = (patch: Partial<Journey>, label: string, key?: string) => ed.change({ ...doc, ...patch }, label, key);
  const setValue = (key: string, v: unknown) => setDoc({ setup: { ...doc.setup!, values: { ...(doc.setup?.values ?? {}), [key]: v } } }, "Edit starting data", "setup-" + key);

  return (
    <div className="panel">
      <header className="panel-head">
        <span className="panel-kicker">Before the first step</span>
        <h2 className="panel-title is-static">Where it starts</h2>
      </header>
      <section className="panel-section">
        <Labeled label="Address" hint={<>Opened at <code>{project.baseURL}</code></>}>
          <AddressInput className="is-mono" value={doc.start} onCommit={(start) => setDoc({ start: start || "/" }, "Change start address")} disabled={!canEdit} />
        </Labeled>
        <Labeled label="Runs on">
          <select className="input" value={doc.viewport ?? project.viewports[0].id} disabled={!canEdit} onChange={(e) => setDoc({ viewport: e.target.value === project.viewports[0].id ? undefined : e.target.value }, "Change screen size")}>
            {project.viewports.map((v) => <option key={v.id} value={v.id}>{v.label}{v.width ? ` · ${v.width} × ${v.height}` : ""}</option>)}
          </select>
        </Labeled>
      </section>

      <section className="panel-section">
        <div className="section-head"><h3>Starting data</h3></div>
        {project.setups.length === 0 ? (
          <p className="muted small">This project has no setups. Add one in <code>journey.config.mjs</code> to create accounts or data before a journey starts.</p>
        ) : (
          <>
            <select className="input" value={doc.setup?.use ?? ""} disabled={!canEdit} onChange={(e) => setDoc({ setup: e.target.value ? { use: e.target.value, preset: project.setups.find((s) => s.id === e.target.value)?.presets[0]?.id } : undefined }, "Change starting data")}>
              <option value="">Nothing: open the app as it is</option>
              {project.setups.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
            {setup?.description && <p className="muted small">{setup.description}</p>}
            {setup && setup.presets.length > 0 && (
              <div className="presets" role="radiogroup" aria-label="Preset">
                {setup.presets.map((p) => (
                  <button key={p.id} type="button" role="radio" aria-checked={p.id === doc.setup?.preset} disabled={!canEdit} className={cx("preset", p.id === doc.setup?.preset && "is-on")} onClick={() => setDoc({ setup: { use: setup.id, preset: p.id } }, `Start from ${p.label}`)}>
                    <b>{p.label}</b>
                    <span>{p.description || p.summary}</span>
                  </button>
                ))}
              </div>
            )}
            {setup && setup.fields.length > 0 && (
              <details className="more" open={edited}>
                <summary>
                  Adjust the details {edited && <span className="badge">edited</span>}
                  {edited && canEdit && <button type="button" className="link" onClick={(e) => (e.preventDefault(), setDoc({ setup: { use: setup.id, preset: doc.setup?.preset } }, "Reset starting data"))}><RotateCcw size={11} /> Reset</button>}
                </summary>
                <SetupForm fields={setup.fields} values={values} onChange={setValue} disabled={!canEdit} />
                {edited && canEdit && <SaveAsStart onSaved={(id) => setDoc({ setup: { use: setup.id, preset: id } }, "Use the new starting point")} setup={setup.id} values={values} />}
              </details>
            )}
            {setup && Object.keys(setup.provides).length > 0 && (
              <div className="provides">
                <span className="field-label">Values you can type into the app</span>
                <div className="provides-list">{Object.entries(setup.provides).map(([name, v]) => <span key={name} className="var" title={`{{${name}}}`}>{v.label}{v.secret ? " ·  hidden" : ""}</span>)}</div>
                <p className="muted small">While recording, click a field and these appear as buttons. They are created fresh for every run and never saved in the file.</p>
              </div>
            )}
          </>
        )}
      </section>

      <section className="panel-section">
        <div className="section-head"><h3>About this journey</h3></div>
        <Labeled label="Description"><CommitInput multiline value={doc.description ?? ""} onCommit={(description) => setDoc({ description: description || undefined }, "Edit description")} placeholder="What a person is trying to do, in a sentence" /></Labeled>
        <Labeled label="Tags" hint="Separate with commas"><CommitInput value={(doc.tags ?? []).join(", ")} onCommit={(v) => setDoc({ tags: v.split(",").map((t) => t.trim()).filter(Boolean) }, "Edit tags")} placeholder="smoke, onboarding" disabled={!canEdit} /></Labeled>
        <p className="muted small file-path">Saved as <code>{ed.detail?.file}</code></p>
      </section>
    </div>
  );
}

// ---- generic starting-data form --------------------------------------------------------------

function options(field: Extract<Field, { type: "select" }>, all: Record<string, unknown>): { value: string; label: string }[] {
  if (field.optionsFrom) {
    const [list, key] = field.optionsFrom.split(".");
    const rows = Array.isArray(all[list]) ? (all[list] as Record<string, unknown>[]) : [];
    return rows.map((r) => String(r[key] ?? "")).filter(Boolean).map((v) => ({ value: v, label: v }));
  }
  return (field.options ?? []).map((o) => (typeof o === "string" ? { value: o, label: o } : o));
}

export function SetupForm({ fields, values, onChange, disabled, all }: { fields: Field[]; values: Record<string, unknown>; onChange: (key: string, value: unknown) => void; disabled?: boolean; all?: Record<string, unknown> }) {
  const root = all ?? values;
  return (
    <div className="setup-form">
      {fields.map((f) => {
        const v = values[f.key];
        if (f.type === "boolean") return <label key={f.key} className="inline"><Switch label={f.label} checked={!!v} onChange={(x) => !disabled && onChange(f.key, x)} /> {f.label}</label>;
        if (f.type === "list") {
          const rows = Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
          const blank = Object.fromEntries(f.fields.map((x) => [x.key, x.default ?? (x.type === "number" ? null : x.type === "boolean" ? false : "")]));
          return (
            <div key={f.key} className="field">
              <span className="field-label">{f.label} <span className="muted">· {rows.length}</span></span>
              <div className="rows">
                {rows.map((row, i) => (
                  <div key={i} className="row-card">
                    <SetupForm fields={f.fields} values={row} all={root} disabled={disabled} onChange={(k, x) => onChange(f.key, rows.map((r, j) => (j === i ? { ...r, [k]: x } : r)))} />
                    {!disabled && <IconButton label={`Remove this ${f.itemLabel ?? "row"}`} onClick={() => onChange(f.key, rows.filter((_, j) => j !== i))}><X size={13} /></IconButton>}
                  </div>
                ))}
              </div>
              {!disabled && (!f.max || rows.length < f.max) && <Button size="sm" icon={<Plus size={13} />} onClick={() => onChange(f.key, [...rows, blank])}>Add {f.itemLabel ?? "row"}</Button>}
              {f.help && <span className="field-hint">{f.help}</span>}
            </div>
          );
        }
        return (
          <Labeled key={f.key} label={f.label} hint={f.help}>
            {f.type === "select" ? (
              <select className="input" disabled={disabled} value={String(v ?? "")} onChange={(e) => onChange(f.key, e.target.value)}>
                {[...new Map([...(v !== undefined && v !== "" ? [{ value: String(v), label: String(v) }] : []), ...options(f, root)].map((o) => [o.value, o])).values()].map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : f.type === "number" ? (
              <CommitInput type="number" min={f.min} max={f.max} disabled={disabled} value={v === null || v === undefined ? "" : String(v)} placeholder={f.nullable ? "none" : ""} onCommit={(x) => onChange(f.key, x === "" ? (f.nullable ? null : 0) : Number(x))} />
            ) : (
              <CommitInput disabled={disabled} value={String(v ?? "")} placeholder={f.placeholder} onCommit={(x) => onChange(f.key, x)} />
            )}
          </Labeled>
        );
      })}
    </div>
  );
}

// ---- runs ------------------------------------------------------------------------------------

export function RunsPanel({ ed, canEdit }: { ed: Editor; canEdit: boolean }) {
  const project = useProject();
  const active = ed.activeRun;
  // A run that was filmed can be watched whole. Runs without a film show exactly what they always did.
  const [watching, setWatching] = useState(false);
  const filmed = ed.viewRun?.film ? (ed.viewRun as typeof ed.viewRun & { film: NonNullable<typeof ed.viewRun.film> }) : null;
  return (
    <div className="panel">
      <header className="panel-head">
        <span className="panel-kicker">History</span>
        <h2 className="panel-title is-static">Runs</h2>
      </header>
      <section className="panel-section">
        {canEdit && (
          <div className="row">
            {project.viewports.map((v, i) => <Button key={v.id} size="sm" variant={i === 0 ? "primary" : "default"} disabled={!!active} onClick={() => ed.run(v.id)}>Run on {v.label.toLowerCase()}</Button>)}
          </div>
        )}
        {active && (
          <div className="run-row is-active">
            <span className="spinner" />
            <div><b>Run #{active.n}</b><span>{active.status === "queued" ? "Waiting for a free browser" : `Step ${Math.min(active.steps.filter((s) => s.status === "passed").length + 1, active.steps.length)} of ${active.steps.length}`}</span></div>
            <Button size="sm" variant="ghost" onClick={() => api.cancel(active.id)}>Stop</Button>
          </div>
        )}
        {ed.runs.length === 0 && !active ? (
          <p className="muted small">No runs yet. Running plays every step in a fresh browser and checks each expectation.</p>
        ) : (
          <ul className="run-list">
            {ed.runs.map((r: RunSummary) => (
              <li key={r.id}>
                <button type="button" className={cx("run-row", ed.viewRun?.id === r.id && "is-selected")} onClick={() => ed.openRun(ed.viewRun?.id === r.id ? null : r.id)}>
                  <StatusDot status={r.status} size={9} />
                  <div>
                    <b>Run #{r.n} · {r.status}</b>
                    <span>{ago(r.startedAt)} · {r.viewport}{r.colorScheme ? ` · ${r.colorScheme}` : ""}{r.durationMs ? ` · ${duration(r.durationMs)}` : ""}{r.by ? ` · ${r.by}` : ""}</span>
                    {r.error && <span className="run-error">{r.error.step !== undefined ? `Step ${r.error.step + 1}: ` : ""}{r.error.message}</span>}
                  </div>
                  {r.film && <Clapperboard size={13} className="run-film" aria-label="Filmed" />}
                </button>
                {filmed && filmed.id === r.id && (
                  <Button size="sm" className="run-watch" icon={<Clapperboard size={14} />} onClick={() => setWatching(true)}>
                    Watch the film · {duration(filmed.film.durationMs)}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {watching && filmed && <FilmPlayer run={filmed} startAt={ed.selected} onClose={() => setWatching(false)} />}
    </div>
  );
}

export function pickTarget(stepId: string) {
  socket.send({ t: "mode", mode: "pick", purpose: "target", token: stepId });
}
