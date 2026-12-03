// Journeys the project described in documents before anyone recorded them. Each is listed with the journeys, shows
// which recorded journeys prove it, and reads as it was written, flow diagram included.
import { ArrowLeft, FileText, Plus } from "lucide-react";
import { useState } from "react";
import { useCan } from "./App";
import { api } from "./lib/api";
import { cx, journeyPath, navigate, plural, useData, useLens, useLocation } from "./lib/util";
import { Markdown } from "./Markdown";
import { Button, useToast } from "./ui";

/** In the library, under the recorded journeys: what is written down, and how much of it a run has proven. */
export function BriefList() {
  const data = useData(() => api.reference(), []);
  const briefs = data.data?.briefs ?? [];
  if (!briefs.length) return null;
  const proven = briefs.filter((b) => b.journeys.length).length;
  return (
    <section className="group briefs">
      <h2 className="group-title">Described<span>{proven} of {briefs.length} recorded</span></h2>
      <ul>
        {briefs.map((b, i) => (
          <li key={b.id} style={{ "--i": Math.min(i, 20) } as React.CSSProperties}>
            <button type="button" className={cx("brief-row", b.journeys.length > 0 && "is-recorded")} onClick={() => navigate(`/brief?id=${encodeURIComponent(b.id)}`)}>
              <FileText size={15} />
              <b>{b.title}</b>
              <span>{b.summary}</span>
              <i>{b.journeys.length ? plural(b.journeys.length, "journey") : "Not recorded"}</i>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function BriefPage() {
  const can = useCan();
  const toast = useToast();
  const lens = useLens();
  const { query } = useLocation();
  const id = query.get("id") ?? "";
  const data = useData(() => api.brief(id), [id]);
  const [busy, setBusy] = useState(false);
  const brief = data.data;
  if (data.error) return <div className="page is-narrow"><p className="muted">{data.error}</p></div>;
  if (!brief) return <div className="page-loading"><span className="spinner is-lg" /></div>;
  const record = async () => {
    setBusy(true);
    try {
      const made = await api.create(brief.title.replace(/^Journey\s+\d+\s*[—–-]\s*/i, ""), { start: "/", brief: brief.id, description: brief.summary, steps: [] });
      navigate(journeyPath(made.id));
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
    setBusy(false);
  };
  return (
    <div className="page brief">
      <header className="brief-head">
        <button type="button" className="screen-back" onClick={() => navigate("/")}><ArrowLeft size={15} />Journeys</button>
        {lens === "dev" && <code>{brief.file}</code>}
        <span className="brief-proof">
          {brief.journeys.map((j) => <button key={j.id} type="button" className="chip is-passed" onClick={() => navigate(`/s/${j.id}`, { morph: true })}>{j.name}</button>)}
          {can.edit && <Button size="sm" variant={brief.journeys.length ? "default" : "primary"} icon={<Plus size={13} />} busy={busy} onClick={record}>Record {brief.journeys.length ? "another" : "this journey"}</Button>}
        </span>
      </header>
      <Markdown text={brief.text} />
    </div>
  );
}
