// Two small pages: a journey laid out for paper (one step to a page, to mark up by hand or hand to someone), and
// what changed lately in the journeys, the definitions and the project's own documents.
import { ArrowLeft, Printer } from "lucide-react";
import { useEffect } from "react";
import { useProject } from "./App";
import { api, files } from "./lib/api";
import { ago, describeCheck, describeStep, journeyPath, navigate, plural, useData, useLocation } from "./lib/util";
import { Button } from "./ui";

export function PrintJourney() {
  const project = useProject();
  const { query } = useLocation();
  const id = query.get("journey") ?? "";
  const data = useData(() => api.journey(id), [id]);
  const d = data.data;
  useEffect(() => void (d && (document.title = `${d.journey.name} · ${project.name}`)), [d, project.name]);
  if (data.error) return <div className="page is-narrow"><p className="muted">{data.error}</p></div>;
  if (!d) return <div className="page-loading"><span className="spinner is-lg" /></div>;
  const setup = project.setups.find((s) => s.id === d.journey.setup?.use);
  const labels = Object.fromEntries(Object.entries(setup?.provides ?? {}).map(([k, v]) => [k, v.label]));
  const pages = [{ n: 0, title: `Starts at ${d.journey.start}`, shot: d.shots.start, checks: [] as string[] }, ...d.journey.steps.map((s, i) => ({ n: i + 1, title: describeStep(s, labels), shot: d.shots.steps[s.id] ?? null, checks: (s.expect ?? []).map(describeCheck) }))];
  return (
    <div className="print">
      <header className="print-bar">
        <button type="button" className="screen-back" onClick={() => navigate(journeyPath(id))}><ArrowLeft size={15} />{d.journey.name}</button>
        <Button size="sm" variant="primary" icon={<Printer size={13} />} onClick={() => window.print()}>Print</Button>
      </header>
      <section className="print-cover">
        <p>{project.name}</p>
        <h1>{d.journey.name}</h1>
        {d.journey.description && <p className="print-lede">{d.journey.description}</p>}
        <dl>
          <div><dt>Steps</dt><dd>{d.journey.steps.length}</dd></div>
          {d.setupSummary && <div><dt>Starts from</dt><dd>{[d.setupSummary.preset ?? d.setupSummary.label, d.setupSummary.summary].filter(Boolean).join(" · ")}</dd></div>}
          <div><dt>File</dt><dd>{d.file}</dd></div>
        </dl>
      </section>
      {pages.map((pg) => (
        <section key={pg.n} className="print-step">
          <header><i>{pg.n === 0 ? "Start" : pg.n}</i><h2>{pg.title}</h2></header>
          {pg.shot ? <img src={files.shot(id, pg.shot.file, pg.shot.at)} alt="" /> : <p className="muted">No picture yet. Run the journey to take one.</p>}
          {pg.checks.length > 0 && <ul>{pg.checks.map((c, i) => <li key={i}>{c}</li>)}</ul>}
          <footer>{pg.shot?.url?.replace(/^https?:\/\/[^/]+/, "")}</footer>
        </section>
      ))}
    </div>
  );
}

const WHAT: Record<string, string> = { A: "added", M: "changed", D: "removed", R: "renamed", "?": "new" };
const kindOf = (p: string) => (p.endsWith(".journey.json") ? "journey" : p.endsWith(".page.json") ? "screen" : p.endsWith(".start.json") ? "starting point" : p.endsWith(".md") ? "document" : "file");
const nameOf = (p: string) => p.split("/").pop()!.replace(/\.(journey|page|start)\.json$|\.md$/, "");

export function ChangesPage() {
  const data = useData(() => api.changes(), []);
  const c = data.data;
  if (!c) return <div className="page-loading"><span className="spinner is-lg" /></div>;
  const Files = ({ list }: { list: { status: string; path: string }[] }) => (
    <ul>{list.slice(0, 40).map((f) => <li key={f.path + f.status} title={f.path}><i className={`is-${f.status}`}>{WHAT[f.status] ?? "changed"}</i><b>{nameOf(f.path)}</b><span>{kindOf(f.path)}</span></li>)}{list.length > 40 && <li><span>and {list.length - 40} more</span></li>}</ul>
  );
  return (
    <div className="page is-narrow changes">
      <div className="page-head"><div><h1>Changes</h1><p className="muted">The last 60 days</p></div></div>
      {!c.git && <p className="muted">This project is not in git, so there is no history to read.</p>}
      {c.pending.length > 0 && <section><h2>Not committed yet<i>{c.pending.length}</i></h2><Files list={c.pending} /></section>}
      {c.commits.map((k) => (
        <section key={k.hash}>
          <h2>{k.subject}<i>{k.by} · {ago(k.at)} · {plural(k.files.length, "file")}</i></h2>
          <Files list={k.files} />
        </section>
      ))}
      {c.git && !c.commits.length && !c.pending.length && <p className="muted">Nothing has changed.</p>}
    </div>
  );
}
