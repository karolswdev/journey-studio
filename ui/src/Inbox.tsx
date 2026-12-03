// Review inbox: every thread across journeys, newest activity first.
import { Github, MessageSquare } from "lucide-react";
import { useEffect, useState } from "react";
import { api, files } from "./lib/api";
import { socket } from "./lib/socket";
import type { Thread } from "./lib/types";
import { ago, cx, markPoint, navigate, useData } from "./lib/util";
import { Empty, Segmented } from "./ui";

export function Inbox() {
  const [scope, setScope] = useState<"open" | "resolved">("open");
  const threads = useData(() => api.threads({ status: scope }), [scope]);
  useEffect(() => socket.on((m) => m.t === "threads" && threads.reload()), []); // eslint-disable-line react-hooks/exhaustive-deps
  const list = threads.data ?? [];
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Review</h1>
          <p className="muted">What people noticed on real screens, pinned to the exact step and run.</p>
        </div>
        <Segmented label="Which threads" value={scope} onChange={setScope} options={[{ value: "open", label: "Open" }, { value: "resolved", label: "Resolved" }]} />
      </div>
      {!threads.data ? (
        <div className="page-loading"><span className="spinner is-lg" /></div>
      ) : list.length === 0 ? (
        <Empty icon={<MessageSquare size={22} />} title={scope === "open" ? "Nothing waiting for review" : "No resolved threads yet"}>
          Open a journey, press Comment and click the picture where something looks or behaves wrong. It lands here for the team.
        </Empty>
      ) : (
        <ul className="inbox">
          {list.map((t: Thread) => {
            const v = t.verdicts.at(-1);
            const target = new URLSearchParams({ thread: t.id });
            if (t.page) {
              target.set("p", t.page);
              if (t.viewport) target.set("size", t.viewport);
              if (t.who) target.set("v", t.who);
            }
            return (
              <li key={t.id}>
                <button type="button" className="inbox-row" onClick={() => navigate(`${t.page ? "/screens" : `/s/${t.journey}`}?${target}`)}>
                  <span className="inbox-thumb">
                    {t.frame && <span className="inbox-picture">
                      <img src={files.thread(t.frame)} alt="" loading="lazy" />
                      {t.mark && <i style={{ left: `${markPoint(t.mark).x * 100}%`, top: `${markPoint(t.mark).y * 100}%` }} />}
                    </span>}
                  </span>
                  <span className="inbox-body">
                    <b>{t.body.split("\n")[0]}</b>
                    <span>{t.journeyName} · {t.page ? t.stepTitle : t.stepIndex === null ? "Starting screen" : `Step ${t.stepIndex + 1}: ${t.stepTitle}`}</span>
                    <span className="muted">#{t.n} · {t.kind} · {t.author} · {ago(t.updatedAt)}{t.activity.filter((a) => a.kind === "comment").length ? ` · ${t.activity.filter((a) => a.kind === "comment").length} replies` : ""}</span>
                  </span>
                  <span className="inbox-side">
                    {v && <span className={cx("chip", v.verdict === "accepted" ? "is-passed" : "is-failed")}>{v.verdict === "accepted" ? "Fix accepted" : "Changes requested"}</span>}
                    {t.github && <span className="chip"><Github size={12} /> #{t.github.number} {t.github.state}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
