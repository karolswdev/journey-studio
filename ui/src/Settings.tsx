import { Copy, Github, KeyRound, UserPlus } from "lucide-react";
import { useState } from "react";
import { useProject } from "./App";
import { api } from "./lib/api";
import type { Role } from "./lib/types";
import { useData } from "./lib/util";
import { Button, Dialog, Labeled, StatusDot, useToast } from "./ui";

/** On a served Studio nothing is recorded or run, so a role says less. */
const SERVED_HELP: Record<Role, string> = {
  viewer: "Can look at journeys, screens and threads",
  reviewer: "Can also comment",
  maintainer: "Can also resolve and reopen threads",
  admin: "Can also manage people",
};
const ROLE_HELP: Record<Role, string> = {
  viewer: "Can look at journeys, runs and threads",
  reviewer: "Can also record, edit, run and comment",
  maintainer: "Can also resolve and reopen threads",
  admin: "Can also manage people",
};

export function Settings({ reloadProject }: { reloadProject: () => void }) {
  const project = useProject();
  return (
    <div className="page is-narrow">
      <div className="page-head"><div><h1>Settings</h1><p className="muted">Most of this lives in <code>journey.config.mjs</code>, so it is versioned with your code.</p></div></div>

      <section className="setting">
        <h2>Project</h2>
        <dl className="facts-list">
          {!project.readOnly && <div><dt>App under test</dt><dd><StatusDot status={project.appReachable ? "passed" : "failed"} /> <code>{project.baseURL}</code> {project.appReachable ? "is answering" : "is not answering"} <button type="button" className="link" onClick={reloadProject}>Check again</button></dd></div>}
          <div><dt>Journey files</dt><dd><code>{project.journeysDir}/*.journey.json</code></dd></div>
          <div><dt>Screen sizes</dt><dd>{project.viewports.map((v) => (v.width ? `${v.label} ${v.width}×${v.height}` : v.label)).join(" · ")}</dd></div>
          <div><dt>Starting data</dt><dd>{project.setups.length ? project.setups.map((s) => `${s.label} (${s.presets.length} presets)`).join(" · ") : "None configured"}</dd></div>
          {!project.readOnly && <div><dt>Run in CI</dt><dd><code>npx journey-studio run</code></dd></div>}
        </dl>
      </section>

      <section className="setting">
        <h2><Github size={16} /> GitHub issues</h2>
        {project.github.enabled ? (
          <p>Threads can be sent to <code>{project.github.repo}</code> as issues with the marked picture. Closing or reopening an issue resolves or reopens its thread, and the other way round.</p>
        ) : (
          <p className="muted">{project.github.repo ? project.github.reason : <>Not connected. Add <code>{"review: { github: { repo: \"owner/name\" } }"}</code> to <code>journey.config.mjs</code> and sign in with the GitHub CLI (<code>gh auth login</code>).</>}</p>
        )}
      </section>

      <People />
    </div>
  );
}

function People() {
  const project = useProject();
  const toast = useToast();
  const admin = project.me.role === "admin";
  const help = project.readOnly ? SERVED_HELP : ROLE_HELP;
  const people = useData(() => (project.access === "team" && admin ? api.people() : Promise.resolve([])), [project.access, admin]);
  const [inviting, setInviting] = useState(false);
  const [issued, setIssued] = useState<{ name: string; key: string } | null>(null);

  if (project.access === "local")
    return (
      <section className="setting">
        <h2>People</h2>
        <p>You are working locally as <b>{project.me.name}</b> (from git). Nobody else can reach this Studio.</p>
        <p className="muted">To share one Studio with a team, host it and set <code>{"review: { access: \"team\" }"}</code>. Each person then signs in with a personal key and a role.</p>
      </section>
    );

  return (
    <section className="setting">
      <div className="row is-between">
        <h2>People</h2>
        {admin && <Button size="sm" icon={<UserPlus size={14} />} onClick={() => setInviting(true)}>Add a person</Button>}
      </div>
      {!admin ? (
        <p>You are signed in as <b>{project.me.name}</b>, a {project.me.role}. {help[project.me.role]}.</p>
      ) : (
        <ul className="people">
          {(people.data ?? []).map((p) => (
            <li key={p.id} className={p.enabled ? "" : "is-off"}>
              <span className="me">{p.name.slice(0, 1).toUpperCase()}</span>
              <div><b>{p.name}{p.id === project.me.id ? " (you)" : ""}</b><span>{p.enabled ? help[p.role] : "Access removed"}</span></div>
              <select className="input" aria-label={`Role for ${p.name}`} value={p.role} disabled={p.id === project.me.id || !p.enabled} onChange={(e) => api.updatePerson(p.id, { role: e.target.value as Role }).then(people.reload, (err) => toast(err.message, { tone: "error" }))}>
                {(Object.keys(ROLE_HELP) as Role[]).map((r) => <option key={r}>{r}</option>)}
              </select>
              <Button size="sm" variant="ghost" icon={<KeyRound size={13} />} disabled={!p.enabled} onClick={() => api.updatePerson(p.id, { rotate: true }).then((r) => r.key && setIssued({ name: p.name, key: r.key }), (err) => toast(err.message, { tone: "error" }))}>New key</Button>
              <Button size="sm" variant="ghost" disabled={p.id === project.me.id} onClick={() => api.updatePerson(p.id, { enabled: !p.enabled }).then(people.reload, (err) => toast(err.message, { tone: "error" }))}>{p.enabled ? "Remove access" : "Restore"}</Button>
            </li>
          ))}
        </ul>
      )}
      {inviting && <Invite onClose={() => setInviting(false)} onDone={(r) => (setInviting(false), setIssued(r), people.reload())} />}
      {issued && (
        <Dialog title={`Key for ${issued.name}`} description="Send this to them privately. It is shown once and cannot be recovered, only replaced." onClose={() => setIssued(null)} footer={<Button variant="primary" icon={<Copy size={14} />} onClick={() => (navigator.clipboard.writeText(issued.key), toast("Copied.", { tone: "success" }))}>Copy key</Button>}>
          <pre className="code">{issued.key}</pre>
        </Dialog>
      )}
    </section>
  );
}

function Invite({ onClose, onDone }: { onClose: () => void; onDone: (r: { name: string; key: string }) => void }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("reviewer");
  const help = useProject().readOnly ? SERVED_HELP : ROLE_HELP;
  return (
    <Dialog title="Add a person" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!name.trim()} onClick={() => api.invite(name, role).then((r) => onDone({ name: r.account.name, key: r.key }), (e) => toast(e.message, { tone: "error" }))}>Create key</Button></>}>
      <Labeled label="Name"><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Labeled>
      <Labeled label="Role" hint={help[role]}>
        <select className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>{(Object.keys(ROLE_HELP) as Role[]).map((r) => <option key={r}>{r}</option>)}</select>
      </Labeled>
    </Dialog>
  );
}
