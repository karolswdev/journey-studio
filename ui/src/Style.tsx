// Style: how the app looks, read from the app. Its colours, type, radii, shadows and timings come from the design
// tokens the running app declares and the text it actually sets, in light and in dark; the project's own words
// (principles, a brand guide) sit beside them. Nothing here is typed in twice.
import { ExternalLink, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { useCan, useProject } from "./App";
import { api, type Token } from "./lib/api";
import { ago, cx, setQuery, useData, useLens, useLocation } from "./lib/util";
import { Markdown } from "./Markdown";
import { Button, Empty, Segmented, useToast } from "./ui";

/** "--color-primary-500" belongs with the other primaries; the family is what comes before the last step. */
const short = (name: string) => name.replace(/^--(color-)?/, "");
const familyOf = (name: string) => short(name).replace(/-\d{2,3}$/, "");
const stepOf = (name: string) => Number(/-(\d{2,3})$/.exec(name)?.[1] ?? -1);
const px = (v: string) => (v.endsWith("rem") || v.endsWith("em") ? parseFloat(v) * 16 : parseFloat(v));

export function Style() {
  const project = useProject();
  const can = useCan();
  const toast = useToast();
  const lens = useLens();
  const { query } = useLocation();
  const data = useData(() => api.style(), []);
  const [busy, setBusy] = useState(false);
  const [dark, setDark] = useState(false);
  const read = data.data?.read ?? null;
  const docs = data.data?.docs ?? [];
  const tab = query.get("doc");
  const doc = docs.find((d) => d.file === tab) ?? null;
  const by = useMemo(() => {
    const out: Record<string, Token[]> = {};
    for (const t of read?.tokens ?? []) (out[t.kind] ??= []).push(t);
    return out;
  }, [read]);
  const colours = useMemo(() => {
    const groups = new Map<string, Token[]>();
    // "--color-gray-100" and "--gray-100" are one colour said twice; the shorter name is kept.
    const seen = new Set<string>();
    for (const t of [...(by.color ?? [])].sort((a, b) => a.name.length - b.name.length)) {
      if (seen.has(short(t.name))) continue;
      seen.add(short(t.name));
      (groups.get(familyOf(t.name)) ?? groups.set(familyOf(t.name), []).get(familyOf(t.name))!).push(t);
    }
    for (const list of groups.values()) list.sort((a, b) => stepOf(a.name) - stepOf(b.name));
    const ramps = [...groups].filter(([, l]) => l.length > 2 && l.every((t) => stepOf(t.name) >= 0 || short(t.name) === familyOf(t.name))).sort((a, b) => a[0].localeCompare(b[0]));
    const inRamp = new Set(ramps.flatMap(([, l]) => l));
    const single = [...groups.values()].flat().filter((t) => !inRamp.has(t)).sort((a, b) => a.name.localeCompare(b.name));
    return { ramps, single };
  }, [by]);
  const hasDark = (read?.tokens ?? []).some((t) => t.dark);
  const refresh = async () => {
    setBusy(true);
    try {
      await api.readStyle();
      data.reload();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
    setBusy(false);
  };
  if (!data.data) return <div className="page-loading"><span className="spinner is-lg" /></div>;
  const colour = (t: Token) => (dark && t.dark ? t.dark : t.value);
  const Swatch = ({ t }: { t: Token }) => <span className="sw" title={`${t.name}\n${colour(t)}`}><i style={{ background: colour(t) }} /><b>{short(t.name)}</b>{lens === "dev" && <code>{colour(t)}</code>}</span>;

  return (
    <div className="page style">
      <div className="page-head">
        <div>
          <h1>Style</h1>
          <p className="muted">{read ? (project.readOnly ? <>Read from the app {ago(read.at)}</> : <>Read from {project.baseURL.replace(/^https?:\/\//, "")} {ago(read.at)}</>) : "Not read yet"}</p>
        </div>
        <div className="screens-tools">
          {hasDark && <Segmented label="Theme" value={dark ? "dark" : "light"} onChange={(v) => setDark(v === "dark")} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />}
          {can.edit && <Button size="sm" icon={<RefreshCw size={13} />} busy={busy} onClick={refresh}>{read ? "Read again" : "Read from the app"}</Button>}
        </div>
      </div>

      {(docs.length > 0 || (data.data.links.length ?? 0) > 0) && (
        <nav className="style-tabs">
          <button type="button" className={cx(!doc && "is-on")} onClick={() => setQuery({ doc: null })}>Tokens</button>
          {docs.map((d) => <button key={d.file} type="button" className={cx(doc?.file === d.file && "is-on")} onClick={() => setQuery({ doc: d.file })}>{d.title}</button>)}
          {data.data.links.map((l) => <a key={l.url} href={/^https?:/.test(l.url) ? l.url : project.baseURL + l.url} target="_blank" rel="noreferrer">{l.title}<ExternalLink size={11} /></a>)}
        </nav>
      )}

      {doc ? (
        doc.problem ? <p className="muted">{doc.problem} <code>{doc.file}</code></p> : <Markdown text={doc.text} />
      ) : !read ? (
        <Empty title="Nothing read yet" action={can.edit ? <Button variant="primary" busy={busy} onClick={refresh}>Read from the app</Button> : undefined}>Opens a few pages of the app in light and dark and lists the colours, type, radii and timings it finds.</Empty>
      ) : (
        <div className={cx("style-body", dark && "is-dark")}>
          {(by.color?.length ?? 0) > 0 && (
            <section>
              <h2>Colour<i>{by.color.length}</i></h2>
              {colours.ramps.map(([family, list]) => (
                <div key={family} className="ramp">
                  <b>{family}</b>
                  <div>{list.map((t) => <span key={t.name} className="ramp-step" title={`${t.name}\n${colour(t)}`}><i style={{ background: colour(t) }} /><span>{short(t.name).slice(family.length).replace(/^-/, "") || "base"}</span></span>)}</div>
                </div>
              ))}
              <div className="sws">{colours.single.map((t) => <Swatch key={t.name} t={t} />)}</div>
            </section>
          )}
          {read.type.length > 0 && (
            <section>
              <h2>Type<i>{read.type.length}</i></h2>
              <div className="types">
                {read.type.slice(0, lens === "dev" ? 40 : 14).map((t) => (
                  <div key={`${t.family}${t.size}${t.weight}`}>
                    <span style={{ fontFamily: t.stack, fontSize: Math.min(t.size, 44), fontWeight: t.weight, lineHeight: 1.15 }}>{t.sample || "Aa"}</span>
                    <code>{t.family} · {t.size}px · {t.weight}{lens === "dev" ? ` · ${t.uses}×` : ""}</code>
                  </div>
                ))}
              </div>
            </section>
          )}
          {(by.radius?.length ?? 0) > 0 && <section><h2>Radius<i>{by.radius.length}</i></h2><div className="shapes">{by.radius.map((t) => <span key={t.name} title={t.name}><i style={{ borderRadius: Math.min(px(t.value), 28) }} /><b>{short(t.name)}</b><code>{t.raw}</code></span>)}</div></section>}
          {(by.shadow?.length ?? 0) > 0 && <section><h2>Shadow<i>{by.shadow.length}</i></h2><div className="shapes is-shadow">{by.shadow.map((t) => <span key={t.name} title={t.raw}><i style={{ boxShadow: t.value }} /><b>{short(t.name)}</b></span>)}</div></section>}
          {(by.length?.length ?? 0) + (by.size?.length ?? 0) > 0 && <section><h2>Size and space<i>{(by.length?.length ?? 0) + (by.size?.length ?? 0)}</i></h2><div className="bars">{[...(by.length ?? []), ...(by.size ?? [])].sort((a, b) => px(a.value) - px(b.value)).map((t) => <span key={t.name}><b>{short(t.name)}</b><i style={{ width: Math.min(px(t.value), 240) }} /><code>{t.raw}</code></span>)}</div></section>}
          {(by.duration?.length ?? 0) + (by.easing?.length ?? 0) > 0 && <section><h2>Motion<i>{(by.duration?.length ?? 0) + (by.easing?.length ?? 0)}</i></h2><div className="bars">{[...(by.duration ?? []), ...(by.easing ?? [])].map((t) => <span key={t.name}><b>{short(t.name)}</b><code>{t.raw}</code></span>)}</div></section>}
          {(by.font?.length ?? 0) > 0 && <section><h2>Fonts<i>{by.font.length}</i></h2><div className="bars">{by.font.map((t) => <span key={t.name}><b>{short(t.name)}</b><code>{t.raw}</code></span>)}</div></section>}
          {lens === "dev" && (by.other?.length ?? 0) > 0 && <section><h2>Other tokens<i>{by.other.length}</i></h2><div className="bars">{by.other.map((t) => <span key={t.name}><b>{t.name}</b><code>{t.raw}</code></span>)}</div></section>}
        </div>
      )}
    </div>
  );
}
